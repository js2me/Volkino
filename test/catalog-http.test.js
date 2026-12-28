'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const url=require('node:url');const http=require('../server/catalog-http');
test('catalog poster proxy only accepts fixed HTTPS image hosts and paths',()=>{
 for(const u of ['https://image.tmdb.org/t/p/w200/a.jpg','https://imagetmdb.com/t/p/w200/a.png','https://images.metahub.space/poster/small/tt123/img','https://img.yts.gg/assets/images/movies/example/medium-cover.jpg'])assert.equal(http.allowedPoster(url.parse(u)),true,u);
 for(const u of ['http://image.tmdb.org/t/p/w200/a.jpg','https://image.tmdb.org@localhost/t/p/w200/a.jpg','https://image.tmdb.org/t/p/w200/../../etc/passwd','https://image.tmdb.org/t/p/w200/a.jpg?x=1','https://img.yts.gg/other','https://127.0.0.1/'])assert.equal(http.allowedPoster(url.parse(u)),false,u);
});
test('catalog feed redirects stay on known HTTPS servers',()=>{
 assert.equal(http.allowedData(url.parse('https://cinemeta-catalogs.strem.io/year/catalog/movie/year/genre=2026.json')),true);
 assert.equal(http.allowedData(url.parse('https://yts.gg/api/v2/list_movies.json')),true);
 for(const u of ['https://evil.test/','http://tmdb.cub.best/','https://tmdb.cub.best@localhost/','https://tmdb.cub.best:8080/'])assert.equal(http.allowedData(url.parse(u)),false,u);
});
test('catalog transport uses the Node 8 HTTPS signature and follows validated redirects',async t=>{
 const https=require('node:https'),{EventEmitter}=require('node:events'),seen=[];
 t.mock.method(https,'get',function(options,callback){
  assert.equal(arguments.length,2,'webOS Node 8 requires get(options, callback)');
  assert.equal(typeof options,'object');assert.equal(typeof callback,'function');
  assert.equal(options.headers['User-Agent'],'VolKino/1.0');seen.push(options.hostname);
  const request=new EventEmitter();request.setTimeout=()=>{};request.destroy=()=>{};
  process.nextTick(()=>{
   const response=new EventEmitter();response.resume=()=>{};
   response.statusCode=seen.length===1?307:200;
   response.headers=seen.length===1?{location:'https://cinemeta-catalogs.strem.io/top/catalog/movie/top.json'}:{'content-type':'application/json'};
   callback(response);
   response.emit('data',Buffer.from('{"metas":[{"id":"tt123"}]}'));response.emit('end');
  });
  return request;
 });
 assert.deepEqual(await http.json('https://v3-cinemeta.strem.io/catalog/movie/top.json'),{metas:[{id:'tt123'}]});
 assert.deepEqual(seen,['v3-cinemeta.strem.io','cinemeta-catalogs.strem.io']);
});

const { EventEmitter } = require('node:events');
const https = require('node:https');

const posterPath = '/t/p/w200/gt213sLVJNtCIY10i40c44naKKd.jpg';
const primary = 'https://image.tmdb.org' + posterPath;
const mirror = 'https://imagetmdb.com' + posterPath;
const fallback = 'https://fxmlparsers.in.net/VilkaDB/?wimg=' + encodeURIComponent(primary);
const wsrv = 'https://wsrv.nl/?url=' + encodeURIComponent(primary) + '&output=jpg';
const {jpeg, png, webp} = require('./helpers/posters');
const posters = require('../server/posters');

function posterFixture(t, respond, settings = {}) {
  const service = posters.create(settings);
  const addresses = [];
  t.mock.method(https, 'get', function (options, callback) {
    assert.equal(arguments.length, 2);
    assert.equal(options.protocol, 'https:');
    assert.equal(options.ecdhCurve, 'auto');
    assert.notEqual(options.rejectUnauthorized, false);
    assert.equal(typeof options.lookup, 'function');
    assert.equal(options.agent, false);
    const address = options.protocol + '//' + options.hostname + options.path;
    addresses.push(address);
    const request = new EventEmitter();
    request.setTimeout = () => {};
    request.destroy = () => {};
    process.nextTick(() => {
      const incoming = respond(address, options);
      if (incoming.stall) return;
      if (incoming.error) {
        request.emit('error', Object.assign(new Error('Network unavailable'), {code: incoming.error}));
        return;
      }
      const response = new EventEmitter();
      response.statusCode = incoming.status || 200;
      response.headers = { 'content-type': incoming.type || 'image/jpeg', location: incoming.location, ...incoming.headers };
      response.resume = () => {};
      callback(response);
      if (response.statusCode !== 200) return;
      response.emit('data', incoming.body || jpeg);
      response.emit(incoming.aborted ? 'aborted' : 'end');
    });
    return request;
  });
  async function request(address, method = 'GET', extra = {}, route='/catalog-poster') {
    const result = {
      writeHead(code, headers) { this.code = code; this.headers = headers; this.headersSent = true; },
      end(body) { this.body = body; },
    };
    await service.serve({method}, result, route, {url:address,...extra});
    return result;
  }
  return { addresses, request, service };
}

test('CUB home posters survive refused TMDB connections and legacy TV TLS errors', async t => {
  const now = Date.now();
  t.mock.timers.enable({apis: ['Date'], now});
  const {addresses,request} = posterFixture(t, address => {
    if (address === primary) return {error:'ECONNREFUSED'};
    if (address === mirror) return {error:'EPROTO'};
    return {};
  });
  const response = await request(primary);
  assert.equal(response.code, 200);
  assert.deepEqual(addresses, [primary, mirror, fallback]);
  assert.deepEqual(response.body, jpeg);
  assert.equal(response.headers['Content-Type'], 'image/jpeg');
  assert.equal(response.headers['Content-Length'], jpeg.length);
  assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
  addresses.length = 0;
  const head = await request(primary, 'HEAD');
  assert.equal(head.code, 200);
  assert.equal(head.body, undefined);
  assert.deepEqual(addresses, []);
  const other = primary.replace('.jpg', '2.jpg');
  assert.equal((await request(other)).code, 200);
  assert.deepEqual(addresses, [fallback.replace('.jpg', '2.jpg')]);
  t.mock.timers.tick(15 * 60 * 1000);
  addresses.length = 0;
  const next = primary.replace('.jpg', '3.jpg');
  assert.equal((await request(next)).code, 200);
  assert.deepEqual(addresses, [next]);
});

test('a broken response is not cached as an image and a missing file does not disable a host', async t => {
  const {addresses,request} = posterFixture(t, address => {
    if (address === primary) return {type:'text/html', body:Buffer.from('not a poster')};
    if (address === mirror) return {status:404};
    return {};
  });
  assert.equal((await request(primary)).code, 200);
  assert.deepEqual(addresses, [primary, mirror, fallback]);
  addresses.length = 0;
  const next = primary.replace('.jpg','2.jpg');
  assert.equal((await request(next)).code, 200);
  assert.deepEqual(addresses, [next]);
});

test('VilkaDB is only an internally constructed fallback for approved TMDB image paths', async t => {
  const {addresses,request} = posterFixture(t, () => ({status:302, location:'https://example.org/not-a-poster'}));
  for (const addr of [fallback, wsrv, primary+'?param=x',primary+'#x',primary.replace('/w200/', '/w200/../'),primary.replace('https:', 'http:'), 'https://other.invalid/a.jpg']) {
    assert.equal((await request(addr)).code,400);
  }
  assert.deepEqual(addresses, []);
  assert.equal((await request(primary)).code,502);
  assert.deepEqual(addresses, [primary, mirror, fallback, wsrv]);
  addresses.length=0;
  const unrelated='https://images.metahub.space/poster/small/tt123/img';
  assert.equal((await request(unrelated)).code,502);
  assert.deepEqual(addresses,[unrelated,unrelated.replace('images.', 'live.'),unrelated.replace('/small/','/medium/')]);
});

test('a truncated image or oversized response cannot become a successful poster', async t => {
  const {addresses,request} = posterFixture(t, address => address === primary ?
    {aborted:true} : address === mirror ? {body:Buffer.alloc(1024 * 1024 + 1)} : {body:Buffer.from('not an image')});
  const response = await request(primary);
  assert.equal(response.code,502);
  assert.deepEqual(addresses, [primary, mirror, fallback, wsrv]);
});

test('the poster deadline also covers stalled DNS or TLS before a response', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: Date.now()});
  const {addresses,request} = posterFixture(t, address => address === primary ? {stall:true} : {});
  const pending = request(primary);
  await new Promise(setImmediate);
  t.mock.timers.tick(4001);
  assert.equal((await pending).code, 200);
  assert.deepEqual(addresses, [primary, mirror]);
});

test('a delayed host is still tried when the other alternatives are unavailable', async t => {
  let first = true;
  const {addresses,request} = posterFixture(t, address => {
    if (first) return address === primary ? {error:'ECONNREFUSED'} : {};
    return address.includes('//image.tmdb.org/') ? {} : {status:503};
  });
  assert.equal((await request(primary)).code, 200);
  assert.deepEqual(addresses,[primary,mirror]);
  first=false;
  addresses.length=0;
  assert.equal((await request(primary.replace('.jpg','2.jpg'))).code, 200);
  assert.deepEqual(addresses,[mirror,fallback,wsrv,primary].map(url => url.replace('.jpg','2.jpg')));
});

test('valid PNG and WebP artwork is served directly, including non-TMDB catalogs', async t => {
  const {addresses,request} = posterFixture(t, address => address === primary ?
    {type:'image/png; charset=binary', body:png} : {type:'image/webp',body:webp});
  const external='https://images.metahub.space/poster/small/tt123/img';
  assert.deepEqual((await request(primary)).body, png);
  assert.deepEqual((await request(external)).body,webp);
  assert.deepEqual(addresses,[primary,external]);
});

test('redirects may only move a poster between approved hosts for the same asset', async t => {
  const imdb = 'https://images.metahub.space/poster/small/tt54321/img';
  const live = imdb.replace('images.', 'live.');
  const {addresses, request} = posterFixture(t, address => {
    if (address === primary) return {status:302, location:mirror.replace('.jpg','other.jpg')};
    if (address === mirror) return {status:301, location:imdb};
    if (address === fallback) return {status:302, location:primary};
    if (address === imdb) return {status:307, location:live};
    return {};
  });
  assert.equal((await request(primary)).code, 200);
  assert.deepEqual(addresses,[primary,mirror,fallback,wsrv]);
  addresses.length = 0;
  assert.equal((await request(imdb)).code, 200);
  assert.deepEqual(addresses,[imdb,live]);
});

test('oversized dimensions, tiny trackers, mismatched MIME and incomplete containers are rejected', () => {
  const check = require('../server/poster-image');
  for (const [type,data] of Object.entries({jpeg,png,webp})) {
    const image = {type:'image/'+type,data};
    assert.equal(check(image),image);
    for (const cut of [1,7,Math.ceil(data.length / 2),data.length-1]) {
      assert.throws(()=>check({...image,data:data.subarray(0,cut)}));
    }
    assert.throws(()=>check({...image,type:'text/html'}));
    assert.throws(()=>check({...image,type:type==='jpeg'?'image/png':'image/jpeg'}));
    assert.throws(()=>check({...image,data:Buffer.concat([data,Buffer.from('<html>')])}));
  }
  for (const n of [1,8192]) {
    const bigJpeg = Buffer.from(jpeg), bigPng = Buffer.from(png), bigWebp = Buffer.from(webp);
    bigJpeg.writeUInt16BE(n, bigJpeg.indexOf(Buffer.from('ffc0','hex'))+7);
    bigPng.writeUInt32BE(n,16);
    bigWebp.writeUInt16LE(n,26);
    for (const [type,data] of Object.entries({jpeg:bigJpeg,png:bigPng,webp:bigWebp}))
      assert.throws(()=>check({type:'image/'+type,data}));
  }
});

test('a misleading Content-Length cannot poison the next cover or its cache', async t => {
  const {addresses, request} = posterFixture(t, address => {
    if (address === primary) return {headers:{'content-length':String(jpeg.length+1)}};
    if (address === mirror) return {headers:{'content-length':'9000000'}};
    return {type:'image/png',body:png};
  });
  assert.deepEqual((await request(primary)).body,png);
  assert.deepEqual((await request(mirror)).body,png);
  assert.deepEqual(addresses,[primary,mirror,fallback]);
});

test('DNS results are checked at connect time, including mixed public and private addresses', async t => {
  const dns = require('node:dns'), answers = [{family:4,address:'8.8.8.8'}];
  t.mock.method(dns,'lookup',(host,opts,done) => {
    assert.equal(opts.all,true);
    done(null,answers);
  });
  let lookup;
  const {request} = posterFixture(t, (_,options) => {
    lookup = options.lookup;
    return {};
  });
  await request(primary);
  const call = () => new Promise((resolve,reject) => lookup('image.tmdb.org',{all:true},(e,a)=>e?reject(e):resolve(a)));
  assert.deepEqual(await call(),answers);
  answers.push({family:4,address:'127.0.0.1'});
  await assert.rejects(call(), {code:'EHOSTUNREACH'});
  answers.splice(0, 2, {family:6,address:'::ffff:192.168.0.1'});
  await assert.rejects(call(), {code:'EHOSTUNREACH'});
});

test('Filmix refreshes expired artwork once without leaking web credentials or allowing cross-origin redirects', async t => {
  const initial = 'https://cdn.filmix.tv/old.jpg', replacement = 'https://cdn.filmix.tv/new.jpg';
  const refresh = [];
  const filmix = {async posterSource(id, force) {
    assert.equal(id, 20);
    refresh.push(force);
    return {url:force ? replacement : initial, web:true, cookie:'private', token:'private'};
  }};
  const {request, addresses, service} = posterFixture(t, (address, options) => {
    assert.equal(JSON.stringify(options.headers).includes('private'),false);
    assert.equal(options.headers.Referer, 'https://filmix.tv/');
    return address === initial ? {status:302,location:'https://invalid.example/substitute.jpg'} : {};
  },{filmix});
  const fetch = () => request(null,'GET',{id:'20'},'/filmix-poster');
  assert.deepEqual((await fetch()).body,jpeg);
  assert.match((await fetch()).headers['Cache-Control'], /no-store/);
  assert.deepEqual(refresh,[false,true]);
  assert.deepEqual(addresses,[initial,replacement]);
  service.clearPrivate();
  assert.equal((await fetch()).code,200);
  assert.deepEqual(refresh,[false,true,false,true]);
});

test('invalid Filmix poster metadata cannot turn the helper into a general image relay', async t => {
  let hint;
  const {request,addresses} = posterFixture(t, () => ({}),{filmix:{posterSource:async()=>hint}});
  let id = 1;
  for (const url of ['http://evil.example/cover.jpg','https://evil.example/cover.jpg',
    'http://thumbs.filmixapp.cyou/other.jpg','http://thumbs.filmixapp.cyou/posters/100/thumbs/w220/title_777.jpg',
    'http://thumbs.filmixapp.cyou/posters/100/thumbs/w220/title_5.jpg?token=123',
    'https://user:password@thumbs.filmixapp.cyou/cover.jpg','https://thumbs.filmixapp.cyou:444/cover.jpg',
    'https://thumbs.filmixapp.cyou/payload.svg','https://thumbs.filmixapp.cyou/other/1.jpg?x=1','https://127.0.0.1/cover.jpg','https://[::1]/cover.jpg']) {
    hint = {url};
    assert.equal((await request(null,'GET',{id:String(id++)},'/filmix-poster')).code,502);
  }
  hint = {web:true,url:'http://thumbs.filmixapp.cyou/posters/100/thumbs/w220/title_12.jpg'};
  assert.equal((await request(null,'GET',{id:'12'},'/filmix-poster')).code,502);
  assert.deepEqual(addresses,[]);
});

test('Retry-After belongs to the final CDN, including access through another redirect', async t => {
  const imdb = 'https://images.metahub.space/poster/small/tt54321/img';
  const {addresses,request} = posterFixture(t, address => address.includes('images.metahub.space') ?
    {status:307,location:address.replace('images.', 'live.')} : {status:429,headers:{'retry-after':'60'}});
  assert.equal((await request(imdb)).code,502);
  assert.equal((await request(imdb.replace('tt54321','tt54322'))).code,502);
  assert.deepEqual(addresses.filter(address=>address.includes('live.metahub.space')),[imdb.replace('images.', 'live.')]);
});
