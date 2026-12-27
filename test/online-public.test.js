'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter, once } = require('node:events');
const { Readable } = require('node:stream');
const { gzipSync } = require('node:zlib');
const { X509Certificate } = require('node:crypto');
const { create } = require('../server/online-public');
const { publicLookup } = require('../server/filmix');

const base = '/online-stream/public/';
const cache = 'https://cache.libria.fun/videos/';
const movie = () => ({
  metadata: { identifier: 'OpenMovie', mediatype: 'movies', collection: ['feature_films'], title: 'Movie' },
  files: [
    { name: 'Part 10.mp4', size: '240', height: '240' },
    { name: 'Part 2.mp4', size: '720', height: '720' },
    { name: 'Part 2_small.mp4', original: 'Part 2.mp4', size: '480', height: '480' },
    { name: 'Private.mp4', private: 'true' },
    { name: 'clip.mov' }, { name: '../other/movie.mp4' },
  ],
});
const anime = () => ({
  id: 12, name: { main: 'Series' }, type: { value: 'TV' },
  is_blocked_by_geo: false, is_blocked_by_copyrights: false,
  episodes: [
    { ordinal: 8, hls_720: cache + '8.m3u8' },
    { ordinal: 4, name: 'Episode', hls_480: cache + 'master.m3u8?ticket=private',
      hls_720: 'https://untrusted.example/bad.m3u8', hls_1080: cache + 'hd.m3u8' },
    { ordinal: 9, is_paid: true, hls_480: cache + 'fee.m3u8' },
    { ordinal: 10, release_id: 13, hls_480: cache + 'wrong.m3u8' },
  ],
});
const json = data => ({ body: JSON.stringify(data), type: 'application/json' });
const playlist = body => ({ body, type: 'application/x-mpegURL' });
const redirect = location => ({ status: 302, headers: { location } });

// Exercise the real HTTP server response and proxy logic without making
// external requests or disabling hostname/DNS validation in production.
function fixture(t, reply) {
  const calls = [];
  let time = 0;
  const adapter = create({
    now: () => time,
    request(options, callback) {
      assert.equal(options.lookup, publicLookup);
      assert.equal(options.protocol, 'https:');
      assert.equal(options.ecdhCurve, 'auto');
      assert.notEqual(options.rejectUnauthorized, false);
      assert.equal(options.agent, false);
      calls.push(options);
      const remote = new EventEmitter();
      remote.setTimeout = (ms, expire) => { remote.expire = expire; };
      remote.destroy = () => { remote.closed = true; };
      remote.end = () => {
        const response = reply(options);
        setImmediate(() => {
          if (remote.closed) return;
          if (response.timeout) return remote.expire();
          if (response.error) return remote.emit('error', { code: response.error });
          const upstream = response.stream || Readable.from([Buffer.from(response.body || '')]);
          upstream.statusCode = response.status || 200;
          upstream.headers = { 'content-type': response.type || '', ...response.headers };
          callback(upstream);
        });
      };
      return remote;
    },
  });
  return {
    adapter, calls, advance(ms) { time += ms; },
    async start() {
      const server = http.createServer((req, res) => adapter.stream(req, res, req.url.slice(base.length)));
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      t.after(() => {
        server.closeAllConnections();
        return new Promise(resolve => server.close(resolve));
      });
      return (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
    },
  };
}

test('Archive search scopes titles, supports a default feed and strips restricted items, URLs and markup', async t => {
  const docs = [
    { identifier: 'closed', title: 'Closed', 'access-restricted-item': 'true' },
    { identifier: '../bad', title: 'Bad' },
    { identifier: 'OpenMovie', title: '<b>Movie &amp; Friends</b>', year: 2008,
      description: '<p>Open movie</p> https://invalid.example/file' },
    { identifier: 'OpenMovie', title: 'Duplicate' },
    ...Array.from({ length: 30 }, (_, i) => ({ identifier: 'id' + i, title: 'Video ' + i })),
  ];
  const { adapter, calls } = fixture(t, () => json({ response: { docs } }));
  const { results } = await adapter.search('archive', '');
  assert.equal(results.length, 20);
  assert.deepEqual(results[0], { id: 'OpenMovie', title: 'Movie & Friends', year: '2008', type: 'movie', description: 'Open movie' });
  assert.equal(results[1].id, 'id0');
  const first = new URL(calls[0].path, 'https://archive.org');
  assert.match(first.searchParams.get('q'), /mediatype:movies.*collection:feature_films.*NOT access-restricted-item:true/);
  assert.doesNotMatch(first.searchParams.get('q'), /title:|opensource_movies/);
  await adapter.search('archive', 'Test") OR ("movie');
  const query = new URL(calls[1].path, 'https://archive.org').searchParams.get('q');
  assert.match(query, /title:\("[^"]+"\)$/);
  assert.equal(calls[1].hostname, 'archive.org');
  assert.match(calls[1].path, /^\/advancedsearch\.php\?/);
});

test('Archive presents stable IDs and grouped qualities and checks access again when granting playback', async t => {
  const data = movie();
  Object.assign(data.metadata, {creator:['Blender Foundation'], description:'<b>Video</b> https://invalid.example/'});
  const { adapter } = fixture(t, () => json(data));
  const post = await adapter.post('archive', 'OpenMovie');
  assert.deepEqual(post.info,{description:'Video',facts:[{label:'Автор',value:'Blender Foundation'}],ratings:[]});
  assert.equal(post.isSeries, false);
  assert.deepEqual(post.files.map(file => file.path), ['Part 2.mp4', 'Part 10.mp4']);
  const selected = post.files[0];
  assert.ok(Number.isSafeInteger(selected.id) && selected.id > 0);
  assert.equal(selected.length, 720);
  assert.deepEqual(selected.qualities, [720, 480]);
  data.files.reverse();
  assert.deepEqual(await adapter.post('archive', 'OpenMovie'), post);
  await assert.rejects(adapter.grant('archive', 'OpenMovie', selected.id, 1080), /качество/);
  data.metadata['access-restricted-item'] = true;
  await assert.rejects(adapter.grant('archive', 'OpenMovie', selected.id, 720), /недоступно/);
  data.metadata['access-restricted-item'] = false;
  data.is_dark = true;
  await assert.rejects(adapter.post('archive', 'OpenMovie'), /недоступно/);
});

test('Archive streams only the selected file across redirects, keeps HEAD/Range and expires its grant', async t => {
  let target = 'https://dn801203.us.archive.org/0/items/OpenMovie/Part%202_small.mp4';
  const mock = fixture(t, ({ path, headers, method }) => {
    if (path === '/metadata/OpenMovie') return json(movie());
    if (path.startsWith('/download/')) return redirect(target);
    if (method === 'HEAD') return { type: 'video/mp4', headers: { 'content-length': '480', 'accept-ranges': 'bytes' } };
    if (headers.Range === 'bytes=900-') return { status: 416, headers: { 'content-range': 'bytes */480' } };
    return { status: 206, type: 'video/mp4', headers: { 'content-length': '4', 'content-range': 'bytes 8-11/480' }, body: 'data' };
  });
  const request = await mock.start();
  const post = await mock.adapter.post('archive', 'OpenMovie');
  const { url } = await mock.adapter.grant('archive', 'OpenMovie', post.files[0].id, 480);
  assert.match(url, /^\/online-stream\/public\/[0-9a-f]{48}\.mp4$/);
  const head = await request(url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), '480');
  assert.equal(await head.text(), '');
  const response = await request(url, { headers: { Range: 'bytes=8-11', Authorization: 'Basic secret', Cookie: 'secret' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 8-11/480');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal(await response.text(), 'data');
  const pair = mock.calls.slice(-2);
  assert.equal(pair[0].path, '/download/OpenMovie/Part%202_small.mp4');
  for (const call of pair) {
    assert.equal(call.headers.Range, 'bytes=8-11');
    assert.doesNotMatch(JSON.stringify(call.headers), /secret/i);
  }
  const invalidRange = await request(url, { headers: { Range: 'bytes=900-' } });
  assert.equal(invalidRange.status, 416);
  assert.equal(invalidRange.headers.get('content-range'), 'bytes */480');
  for (target of ['https://127.0.0.1/evil.mp4', 'https://dn801203.us.archive.org/0/items/Wrong/video.mp4']) {
    assert.equal((await request(url)).status, 502);
    assert.equal(mock.calls.at(-1).hostname, 'archive.org');
  }
  const count = mock.calls.length;
  assert.equal((await request(url + '/other')).status, 403);
  assert.equal((await request(url, { headers: { Range: 'bytes=1-3,5-' } })).status, 416);
  mock.advance(4 * 3600000);
  assert.equal((await request(url)).status, 410);
  assert.equal(mock.calls.length, count);
});

test('AniLibria preserves sparse episode order, hides nonpublic media and rechecks regional and copyright blocks', async t => {
  const data = anime();
  Object.assign(data, {
    rating:{average:8.32, votes:344}, mal:{rating:6.46,votes:6557,url:'https://invalid.example/'},
    shikimori:{rating:7.38,votes:536}, age_rating:{label:'16+'}, genres:[{name:'Фэнтези'}],
  });
  const mock = fixture(t, ({ path }) => {
    if (path === '/api/v1/anime/releases/12') return json(data);
    return json([data, { ...data, id: 13, is_blocked_by_geo: true }, { ...data, id: 14, is_blocked_by_copyrights: true }]);
  });
  const feed = await mock.adapter.search('anilibria', '');
  assert.match(mock.calls[0].path, /^\/api\/v1\/anime\/releases\/latest\?limit=20$/);
  assert.deepEqual(feed.results.map(r => r.id), ['12']);
  assert.equal(feed.results[0].type, 'tv');
  await mock.adapter.search('anilibria', 'Красный & синий');
  assert.equal(mock.calls[1].path, '/api/v1/app/search/releases?query=' + encodeURIComponent('Красный & синий'));
  const post = await mock.adapter.post('anilibria', '12');
  assert.deepEqual(post.info.ratings,[
    {name:'AniLibria',value:8.32,scale:10,votes:344},
    {name:'MyAnimeList',value:6.46,scale:10,votes:6557},
    {name:'Shikimori',value:7.38,scale:10,votes:536},
  ]);
  assert.deepEqual(post.info.facts.map(item=>item.value),['Фэнтези','16+']);
  data.mal.rating=16;
  data.shikimori.votes=0;
  data.rating.average=0;
  assert.deepEqual((await mock.adapter.post('anilibria','12')).info.ratings,[]);
  assert.equal(post.isSeries, true);
  assert.deepEqual(post.files.map(f => f.id), [4, 8]);
  assert.deepEqual(post.files[0].qualities, [1080, 480]);
  assert.doesNotMatch(JSON.stringify([post, feed]), /https?:|private|m3u8/);
  await assert.rejects(mock.adapter.grant('anilibria', '12', 4, 720), /недоступно/);
  for (const flag of ['is_blocked_by_geo', 'is_blocked_by_copyrights']) {
    data[flag] = true;
    await assert.rejects(mock.adapter.grant('anilibria', '12', 4, 480), /недоступен/);
    data[flag] = false;
  }
  data.episodes = [{ ordinal: 1, hls_480: 'http://cache.libria.fun/bad.m3u8', hls_720: 'https://cache.libria.fun:8443/bad.m3u8',
    hls_1080: 'https://user@cache.libria.fun/bad.m3u8' }];
  await assert.rejects(mock.adapter.post('anilibria', '12'), /Нет доступных видео/);
});

test('HLS playlists, relative URI attributes and segment redirects use local opaque, grant-scoped paths', async t => {
  const mock = fixture(t, ({ path, hostname }) => {
    if (hostname === 'anilibria.top') return json(anime());
    if (path === '/videos/master.m3u8?ticket=private') return playlist('#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=100\r\nlow/index.m3u8\r\n');
    if (path === '/videos/low/index.m3u8') {
      return playlist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="../key.bin"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:10,\n' + cache + 'low/seg.ts\n#EXT-X-ENDLIST\n');
    }
    if (path === '/videos/key.bin') return { type: 'application/octet-stream', body: 'key' };
    if (path === '/videos/low/init.mp4') return { type: 'video/mp4', body: 'init' };
    if (path === '/videos/low/seg.ts') return redirect('https://cache-cloud21.libria.fun/segment.ts?cdn=private');
    if (hostname === 'cache-cloud21.libria.fun') return {
      status: 206, type: 'video/mp2t', headers: { 'content-range': 'bytes 0-3/123' }, body: 'data',
    };
    return { status: 404 };
  });
  const request = await mock.start();
  const { url } = await mock.adapter.grant('anilibria', '12', 4, 480);
  const master = await (await request(url, { headers: { Range: 'bytes=0-' } })).text();
  assert.equal(mock.calls.at(-1).headers.Range, undefined);
  const head = await request(url, { method: 'HEAD' });
  assert.equal(head.headers.get('content-type'), 'application/vnd.apple.mpegurl');
  assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(master));
  const nested = master.split('\n').find(line => line.startsWith(base));
  const body = await (await request(nested)).text();
  assert.doesNotMatch(master + body, /https?:|private|low\/|init\.mp4|\.\.\/|libria\.fun/);
  const [key, init] = Array.from(body.matchAll(/URI="([^"]+)"/g), m => m[1]);
  assert.equal(await (await request(key)).text(), 'key');
  assert.equal(await (await request(init)).text(), 'init');
  const path = body.split('\n').find(line => line.startsWith(base));
  const result = await request(path, { headers: { Range: 'bytes=0-3' } });
  assert.equal(result.status, 206);
  assert.equal(await result.text(), 'data');
  assert.equal(mock.calls.at(-1).headers.Range, 'bytes=0-3');
  const next = await mock.adapter.grant('anilibria', '12', 4, 0);
  assert.equal((await request(path.replace(url, next.url))).status, 403);
  assert.equal((await request(path + '/foo')).status, 403);
});

test('invalid public requests, oversized metadata, bad redirects and untrusted manifests fail closed', async t => {
  let response = { status: 500 };
  const mock = fixture(t, () => response);
  await assert.rejects(mock.adapter.search('other', 'test'));
  await assert.rejects(mock.adapter.search('archive', 'x'.repeat(161)));
  await assert.rejects(mock.adapter.post('archive', '../admin'));
  await assert.rejects(mock.adapter.post('anilibria', '12?path=/'));
  await assert.rejects(mock.adapter.grant('archive', 'OpenMovie', -1, 0));
  assert.equal(mock.calls.length, 0);
  for (response of [{ timeout: true }, { body: 'bad-json' }, { body: ' '.repeat(6 * 1024 * 1024 + 1) },
    redirect('https://untrusted.example/'), redirect('http://archive.org/advancedsearch.php')]) {
    await assert.rejects(mock.adapter.search('archive', 'test'));
  }
  response = json(anime());
  const { url } = await mock.adapter.grant('anilibria', '12', 4, 0);
  const request = await mock.start();
  for (response of [
    playlist('not a manifest'), playlist('#EXTM3U\nhttp://cache.libria.fun/bad.ts'),
    playlist('#EXTM3U\n//127.0.0.1/bad.ts'),
    playlist('#EXTM3U\n#EXT-X-MAP:URI="https://cache.libria.fun.invalid/file.mp4"'),
    playlist('#EXTM3U\n#EXT-X-KEY:URI=bad.txt'), playlist('#EXTM3U\n' + ' '.repeat(512 * 1024)),
    playlist('#EXTM3U\n' + 'seg.ts\n'.repeat(4097)), playlist('#EXTM3U\n' + '\n'.repeat(16384)),
    redirect('https://example.invalid/media.m3u8'), redirect('https://cache.libria.fun/master.m3u8'),
  ]) {
    assert.equal((await request(url)).status, 502);
  }
  assert.ok(mock.calls.every(call => ['archive.org', 'anilibria.top', 'cache.libria.fun'].includes(call.hostname)));
});

test('metadata redirects and response body share a single deadline', async t => {
  for (const again of [true, false]) {
    const mock = fixture(t, ({ path }) => {
      mock.advance(11000);
      return mock.calls.length === 1 || again ? redirect(path) : json(movie());
    });
    await assert.rejects(mock.adapter.post('archive', 'OpenMovie'), again ? /вовремя/ : /прерван/);
    assert.equal(mock.calls.length, 2);
  }
});

test('closing playback releases the upstream stream and a truncated playlist fails cleanly', async t => {
  const source = new Readable({ read() {} });
  source.push(Buffer.from('playing'));
  const closed = once(source, 'close', { signal: AbortSignal.timeout(3000) });
  const interrupted = new Readable({ read() {
    this.push(Buffer.from('#EXTM3U\nseg.ts\n'));
    this.emit('aborted');
  } });
  const mock = fixture(t, ({ hostname, path }) => {
    if (path === '/metadata/OpenMovie') return json(movie());
    if (hostname === 'anilibria.top') return json(anime());
    if (hostname === 'cache.libria.fun') return { stream: interrupted, type: 'application/x-mpegURL' };
    return { stream: source, type: 'video/mp4' };
  });
  const request = await mock.start();
  const post = await mock.adapter.post('archive', 'OpenMovie');
  const { url } = await mock.adapter.grant('archive', 'OpenMovie', post.files[0].id, 0);
  const playing = await request(url);
  assert.equal(playing.status, 200);
  const reader = playing.body.getReader();
  assert.equal(Buffer.from((await reader.read()).value).toString(), 'playing');
  await reader.cancel();
  await closed;
  assert.ok(source.destroyed);
  const animeGrant = await mock.adapter.grant('anilibria', '12', 4, 0);
  assert.equal((await request(animeGrant.url)).status, 502);
  assert.ok(interrupted.destroyed);
});

const culturePage = pageProps => ({
  type: 'text/html',
  headers: { 'content-encoding': 'gzip' },
  body: gzipSync('<script>unrelated()</script><script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({ props: { pageProps } }) + '</script>'),
});
const cultureHost = 'https://video-playlist.culture.ru';
const culturePath = id => '/file/start/api_free_episode_' + id + '/abc/123.m3u8';
const cultureMovie = () => ({
  _id: 42, name: 'series', title: 'История', status: 'published', playerType: 'builtIn',
  year: 2005, useRights: 'Разрешено',
  participants: [{person:{title:'Имя Фамилия'},type:{name:'director'}},{person:{title:'Актёр'},type:{name:'actor'}}],
  shortText: '[HTML]<b>Две серии</b>[/HTML][ФОТОВРЕЗКА][URL=/materials/177550/]Подпись[/URL][/ФОТОВРЕЗКА]' +
    '[P][B]Про[/B] [URL=/s/s_peterburg/]Петербург[/URL].[/P][BR][i]Кино[/i]' +
    '[ЛИНИЯ][H2]О [URLEXTERNAL=/persons/8263/mihail-bulgakov]Булгакове[/URLEXTERNAL][/H2] https://example.com/',
  materials: [123, 8, 52].map((id, i) => ({
    _id: id, type: 'video', status: 'published', title: 'Серия ' + (i + 1),
    files: [{ _id: id + 10, type: 'video', size: '128', publicId: culturePath(id), isPaid: i === 1 }],
  })),
});
const culturePlayer = id => ({
  _id: id, videoId: id + 10,
  sources: [{ src: cultureHost + culturePath(id), type: 'application/x-mpegURL' }],
});
const cultureMaster = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=123,RESOLUTION=428x240\n' +
  '240.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=234,RESOLUTION=640x360\n' + cultureHost + '/vod/360.m3u8\n';

test('Culture catalog checks native player availability, filters external results and caches only summaries', async t => {
  let reset = true;
  const movie = cultureMovie();
  const mock = fixture(t, ({ path, headers, hostname }) => {
    assert.equal(hostname, 'www.culture.ru');
    assert.equal(headers['Accept-Encoding'], 'gzip');
    if (reset) { reset = false; return { error: 'ECONNRESET' }; }
    if (path.startsWith('/live/cinema/movies')) return culturePage({ movies: [
      { _id: 42, name: 'series' }, { _id: 42, name: 'series' }, { _id: 22, name: 'external' },
      { _id: 67, name: '../admin' }, { _id: 66, name: 'unavailable' }, { _id: 68, name: 'paid', isPaid: true },
    ] });
    if (path === '/live/movies/42/series') return culturePage({ movie });
    if (path === '/live/movies/22/external')
      return culturePage({ movie: { ...movie, _id: 22, name: 'external', playerType: 'external' } });
    return { timeout: true };
  });
  const feed = await mock.adapter.search('culture', '');
  assert.equal(mock.calls[0].path, '/live/cinema/movies');
  assert.deepEqual(feed.results, [{
    id: '42.series', title: 'История', type: 'tv', year: '2005', description: 'Две серии Про Петербург. Кино О Булгакове',
  }]);
  assert.equal(mock.calls.length, 6);
  const query = 'История & друзья';
  const list = await mock.adapter.search('culture', query);
  assert.equal(mock.calls[6].path, '/live/cinema/movies?query=' + encodeURIComponent(query));
  assert.deepEqual(list, feed);
  assert.equal(mock.calls.filter(c => c.path === '/live/movies/42/series').length, 1);
  movie.isBlocked = true;
  await assert.rejects(mock.adapter.post('culture', '42.series'), /нет открытого видео/);
  assert.equal(mock.calls.filter(c => c.path === '/live/movies/42/series').length, 2);
});

test('Culture retries a transient connection timeout once within the original deadline', async t => {
  for (const advance of [15000, 20000]) {
    const mock = fixture(t, () => {
      if (mock.calls.length > 1) return culturePage({ movies: [] });
      mock.advance(advance);
      return { timeout: true };
    });
    const pending = mock.adapter.search('culture','Тест');
    if (advance < 20000) assert.deepEqual(await pending, {results:[]});
    else await assert.rejects(pending,/не ответил вовремя/);
    assert.equal(mock.calls.length,advance < 20000 ? 2 : 1);
  }
});

test('Culture uses published material IDs, checks episode quality at playback, rewrites adaptive HLS and seeks', async t => {
  const mock = fixture(t, ({ path, hostname }) => {
    if (path === '/live/movies/42/series') return culturePage({ movie: cultureMovie() });
    if (path.startsWith('/embedded/material/')) return culturePage({ material: culturePlayer(+path.split('/').at(-1)) });
    if (path.startsWith('/file/start/')) return redirect(cultureHost + '/vod/master.m3u8');
    if (path === '/vod/master.m3u8') return playlist(cultureMaster);
    if (path === '/vod/240.m3u8') return playlist('#EXTM3U\n#EXTINF:4,\nhttps://video-cnd.culture.ru/segment.ts\n#EXT-X-ENDLIST\n');
    if (hostname === 'video-cnd.culture.ru') return { status: 206, type: 'video/mp2t',
      headers: { 'content-range': 'bytes 0-3/1200' }, body: 'data' };
    return { status: 404 };
  });
  const post = await mock.adapter.post('culture', '42.series');
  assert.equal(post.isSeries, true);
  assert.equal(post.info.director, 'Имя Фамилия');
  assert.deepEqual(post.info.facts.map(item => item.value), ['Имя Фамилия','Актёр']);
  assert.deepEqual(post.files.map(f => [f.id, f.path, f.qualities]), [
    [123, 'Серия 1', [360, 240]], [52, 'Серия 3', [360, 240]],
  ]);
  assert.doesNotMatch(JSON.stringify(post), /https?|m3u8|api_free|culture\.ru/);
  await assert.rejects(mock.adapter.grant('culture', '42.series', 8, 0));
  const request = await mock.start();
  const fixed = await mock.adapter.grant('culture', '42.series', 52, 240);
  assert.ok(mock.calls.some(c => c.path === '/embedded/material/52'));
  assert.ok(mock.calls.some(c => c.path === culturePath(52)));
  const selected = await (await request(fixed.url)).text();
  assert.equal(mock.calls.at(-1).path, '/vod/240.m3u8');
  const adaptive = await mock.adapter.grant('culture', '42.series', 123, 0);
  const master = await (await request(adaptive.url)).text();
  assert.match(master, /RESOLUTION=640x360/);
  const nested = master.split('\n').find(line => line.startsWith(base));
  const medium = await (await request(nested)).text();
  assert.doesNotMatch(master + medium + selected, /https?|culture\.ru|segment\.ts/);
  const segment = medium.split('\n').find(line => line.startsWith(base));
  const result = await request(segment, { headers: { Range: 'bytes=0-3' } });
  assert.equal(result.status, 206);
  assert.equal(await result.text(), 'data');
  assert.equal(mock.calls.at(-1).headers.Range, 'bytes=0-3');
});

test('Culture refuses stale rights, external players, changed video IDs, encrypted streams and provider crossovers', async t => {
  let movie = cultureMovie(), material = culturePlayer(123), manifest = playlist(cultureMaster);
  const mock = fixture(t, ({ path }) => {
    if (path === '/live/movies/42/series') return culturePage({ movie });
    if (path === '/embedded/material/123') return culturePage({ material });
    return manifest;
  });
  const grant = () => mock.adapter.grant('culture', '42.series', 123, 0);
  for (const id of ['42', '../42.series', '42.other/name', '42.escaped%2f', '0.series', '42.series?q=a'])
    await assert.rejects(mock.adapter.post('culture', id));
  assert.equal(mock.calls.length, 0);
  for (const flag of [{ status: 'draft' }, { isPaid: true }, { geoBlocked: true }, { useRights: 'Запрещено' },
    { rightsLicenseExpirationDate: '1969-01-01' }, { externalUrl: 'https://example.com/play' }, { name: 'other' }]) {
    movie = { ...cultureMovie(), ...flag };
    await assert.rejects(grant());
  }
  movie = cultureMovie();
  for (const flag of [{ videoId: 104 }, { showWatermark: true }, { requiresAuth: true }, { hasAds: true },
    { sources: [{ src: 'https://untrusted.example/a.m3u8', type: 'application/x-mpegURL' }] }]) {
    material = { ...culturePlayer(123), ...flag };
    await assert.rejects(grant());
  }
  material = culturePlayer(123);
  const { url } = await grant();
  const request = await mock.start();
  for (manifest of [redirect(cache + 'cross.m3u8'), playlist(cultureMaster.replace('240.m3u8', cache + 'cross.m3u8')),
    playlist('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"\nsecret.ts\n')]) {
    await assert.rejects(grant());
    assert.equal((await request(url)).status, 502);
  }
  assert.ok(mock.calls.every(c => ['www.culture.ru', 'video-playlist.culture.ru'].includes(c.hostname)));
});

test('Culture bounds all page and manifest requests by one deadline and the bundled root matches GlobalSign R46', async t => {
  const root = new X509Certificate(require('../server/online-culture-root'));
  assert.equal(root.fingerprint256.replaceAll(':', ''), '4FA3126D8D3A11D1C4855A4F807CBAD6CF919D3A5A88B03BEA2C6372D93C40C9');
  assert.equal(root.ca, true);
  const mock = fixture(t, ({ path }) => {
    mock.advance(11000);
    if (path === '/live/movies/42/series') return culturePage({ movie: cultureMovie() });
    return culturePage({ material: culturePlayer(123) });
  });
  await assert.rejects(mock.adapter.post('culture', '42.series'), /прерван/);
  await assert.rejects(mock.adapter.grant('culture', '42.series', 123, 0), /прерван/);
  assert.equal(mock.calls.length, 4);
  assert.ok(mock.calls.every(c => c.ca === undefined));
});
