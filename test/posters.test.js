'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../server/posters');
const transport = require('../server/catalog-http');
const { jpeg, png } = require('./helpers/posters');
const original = {data:jpeg, type:'image/jpeg'}, replacement = {data:png, type:'image/png'};
const path = '/t/p/w200/example.jpg';
const primary = 'https://image.tmdb.org' + path;
const mirror = 'https://imagetmdb.com' + path;
const turn = () => new Promise(setImmediate);

function fixture(t, fetch, options = {}) {
  let time = Date.now();
  const service = create({now:()=>time, ...options}), calls = [];
  t.mock.method(transport, 'image', (url, source, deadline) => {
    calls.push(url);
    return fetch(url, source, deadline);
  });
  async function request(url=primary, params={}, route='/catalog-poster', method='GET') {
    const result = {
      writeHead(code,headers) { Object.assign(this,{code,headers,headersSent:true}); },
      end(body) { this.body = body; }
    };
    await service.serve({method},result,route,{url,...params});
    return result;
  }
  return {request, calls, service, advance: ms => { time += ms; }};
}

test('legacy, catalog, mirror and HEAD requests for one image share one download', async t => {
  const {request,calls} = fixture(t, async () => { await turn(); return original; });
  const responses = await Promise.all([
    request(primary),request(mirror),request('', {path},'/poster'),request('',{path},'/poster','HEAD')
  ]);
  assert.deepEqual(calls,[primary]);
  for (const result of responses) {
    assert.equal(result.code,200);
    assert.equal(result.headers['Content-Length'],jpeg.length);
  }
  assert.equal(responses[3].body,undefined);
  assert.deepEqual((await request(mirror)).body,jpeg);
  assert.equal(calls.length,1);
});

test('the fallback is cached under its own IMDb ID, even if a caller pairs it with a different film', async t => {
  const {request,calls,advance} = fixture(t, async (url,source) => {
    if (source.provider === 'cinemeta') return replacement;
    if (calls.length > 5) return original;
    throw Object.assign(Error(),{status:404});
  });
  const backup = {imdb:'tt123'};
  assert.deepEqual((await request(primary,backup)).body,png);
  assert.equal(calls.length,5);
  assert.match(calls[4],/\/poster\/small\/tt123\/img$/);
  advance(4000);
  assert.deepEqual((await request(primary,backup)).body,png);
  assert.equal(calls.length,5,'a warm fallback is served even if all primary hosts are offline');
  assert.deepEqual((await request(primary)).body,jpeg);
  assert.equal(calls.length,6);
  assert.deepEqual((await request(primary,{imdb:'tt456'})).body,jpeg);
  for (const imdb of ['https://invalid.example', 'tt123?redirect=bad', ['tt123','tt456']])
    assert.equal((await request(primary,{imdb})).code,400);
  assert.equal(calls.length,6);
});

test('cached covers are immediate during one background refresh and survive an outage', async t => {
  let online = false, finish;
  const {request,calls,advance} = fixture(t, async () => {
    if (calls.length === 1) return original;
    if (!online) throw Object.assign(Error(), {code:'ENETUNREACH'});
    return new Promise(resolve => {finish = resolve;});
  });
  await request();
  advance(25*3600000);
  const stale = await request();
  assert.deepEqual(stale.body,jpeg);
  assert.match(stale.headers['Cache-Control'], /no-store/);
  await turn();
  assert.equal(calls.length,5);
  assert.deepEqual((await request()).body,jpeg);
  assert.equal(calls.length,5);
  advance(61000);
  online = true;
  const responses = await Promise.all([request(),request(mirror),request()]);
  for (const response of responses) assert.deepEqual(response.body,jpeg);
  assert.equal(calls.length,6);
  finish(replacement);
  await turn();
  assert.deepEqual((await request()).body,png);
  assert.equal(calls.length,6);
});

test('decoder retries for a poster and backdrop wait for the same repair and bypass identical bytes', async t => {
  const {request,calls} = fixture(t, async url => {
    await turn();
    return url === primary ? original : replacement;
  });
  await request();
  const retry = () => request(primary,{retry:'1'});
  for (const result of await Promise.all([retry(),retry()])) {
    assert.deepEqual(result.body,png);
    assert.match(result.headers['Cache-Control'], /no-store/);
  }
  assert.deepEqual((await retry()).body,png);
  assert.deepEqual(calls,[primary,primary,mirror]);
});

test('failed decoder repair keeps the last copy, with a bounded retry rate', async t => {
  const {request,calls} = fixture(t, () => original);
  await request();
  for (let i=0;i<10;i++) assert.deepEqual((await request(primary,{retry:'1'})).body,jpeg);
  assert.deepEqual((await request(primary)).body,jpeg);
  assert.equal(calls.length,5);
});

test('an outage triggers a short cooldown across the row but recovery works without restarting', async t => {
  let down = true;
  const {request,calls,advance} = fixture(t, async () => {
    if (down) throw Object.assign(Error(), {code:'ENETUNREACH'});
    return original;
  });
  const first = await request();
  assert.match(first.headers['Cache-Control'],/no-store/);
  assert.equal(first.code,502);
  assert.equal((await request()).code,502);
  assert.equal((await request(primary.replace('example','another'))).code,502);
  assert.equal(calls.length,4);
  down = false; advance(3100);
  assert.deepEqual((await request()).body,jpeg);
  assert.equal(calls.length,5);
});

test('HTTP 429 Retry-After is respected even when other hosts are unavailable', async t => {
  const {request,calls,advance} = fixture(t, async url => {
    const limited = url.startsWith('https://image.tmdb.org');
    throw Object.assign(Error(), {status:limited ? 429 : 404, retryAfter:'10'});
  });
  await request();
  advance(4000);
  await request();
  assert.equal(calls.filter(url=>url===primary).length,1);
  advance(7000);
  await request();
  assert.equal(calls.filter(url=>url===primary).length,2);
});

test('the full row is serialized in bounded batches and the queue sheds excess work', async t => {
  let active = 0, peak = 0;
  const {request,calls} = fixture(t, async () => {
    peak = Math.max(peak, ++active);
    await turn();
    active--;
    return original;
  });
  const results = await Promise.all(Array.from({length:120}, (_,i) => request(primary.replace('example','title'+i))));
  assert.equal(peak,5);
  assert.equal(calls.length,85);
  assert.equal(results.filter(r=>r.code===200).length,85);
  assert.equal(results.filter(r=>r.code===502).length,35);
  assert.equal(active,0);
});

test('a late private poster cannot leak across a Filmix session change', async t => {
  let finish;
  const filmix = {posterSource: async id => ({url:'https://cdn.filmix.tv/'+id+'.jpg',web:true})};
  const {request,calls,service} = fixture(t, async () => {
    if (calls.length === 1) return new Promise(resolve => {finish = resolve;});
    return replacement;
  },{filmix});
  const fetch = () => request('',{id:'4'},'/filmix-poster');
  const previous = fetch();
  await turn();
  service.clearPrivate();
  assert.deepEqual((await fetch()).body,png);
  finish(original);
  assert.equal((await previous).code,502);
  assert.deepEqual((await fetch()).body,png);
  assert.equal(calls.length,2);
});

test('Filmix timeout includes a stalled metadata lookup', async t => {
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
  const filmix = {posterSource:()=>new Promise(()=>{})};
  const {request,calls} = fixture(t, () => original,{filmix});
  const pending = request('',{id:'7'},'/filmix-poster');
  await turn();
  t.mock.timers.tick(6001);
  assert.equal((await pending).code,502);
  assert.equal(calls.length,0);
});

test('a decoder failure on the cached IMDb backup rechecks the recovered primary host', async t => {
  let down = true;
  const {request,calls,advance} = fixture(t, async (url,source) => {
    if (source.provider === 'cinemeta') return replacement;
    if (down) throw Object.assign(Error(), {code:'ECONNREFUSED'});
    return original;
  });
  const params = {imdb:'tt777'};
  assert.deepEqual((await request(primary,params)).body,png);
  down = false;
  advance(5000);
  const before = calls.length;
  const results = await Promise.all([request(primary,{...params,retry:'1'}),request(mirror,{...params,retry:'1'})]);
  for (const response of results) assert.deepEqual(response.body,jpeg);
  assert.deepEqual(calls.slice(before),[primary]);
  assert.deepEqual((await request(primary,params)).body,jpeg);
});

for (const kind of ['mobile','web']) {
  test(kind + ' Filmix stalls close all metadata requests before another batch begins', async t => {
    const {EventEmitter} = require('node:events');
    t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
    let active = 0, peak = 0;
    function stall() {
      const request = new EventEmitter();
      request.end = () => {};
      request.destroy = () => { active--; };
      peak = Math.max(peak, ++active);
      return request;
    }
    if (kind === 'mobile') t.mock.method(require('node:http'),'get',stall);
    else t.mock.method(require('node:https'),'request',stall);
    const adapter = require('../server/filmix').create({getConfig:()=>({
      filmixTransport:kind, filmixWebHash:'example', filmixWebAccessToken:'example',filmixDeviceId:'0123456789abcdef'
    })});
    const {request,calls} = fixture(t,()=>original,{filmix:adapter,now:Date.now});
    const pending = Promise.all(Array.from({length:15},(_,i)=>request('',{id:String(i+1)},'/filmix-poster')));
    await turn();
    assert.equal(active,5);
    for (const elapsed of [6000,6000,3000]) {
      t.mock.timers.tick(elapsed);
      await turn();
    }
    const responses = await pending;
    assert.equal(responses.every(res=>res.code===502),true);
    assert.equal(calls.length,0);
    assert.equal(peak,5);
    assert.equal(active,0);
  });
}
