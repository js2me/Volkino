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
const jpeg = Buffer.from('ffd8ffe000104a464946000101010060ffd9', 'hex');

function posterFixture(t, respond) {
  // Each independent helper starts with a clean network failure history.
  delete require.cache[require.resolve('../server/catalog-http')];
  const catalog = require('../server/catalog-http');
  const addresses = [];
  t.mock.method(https, 'get', function (options, callback) {
    assert.equal(arguments.length, 2);
    assert.equal(options.protocol, 'https:');
    const address = url.format(options);
    addresses.push(address);
    const request = new EventEmitter();
    request.setTimeout = () => {};
    request.destroy = () => {};
    process.nextTick(() => {
      const incoming = respond(address);
      if (incoming.stall) return;
      if (incoming.error) {
        request.emit('error', Object.assign(new Error('Network unavailable'), {code: incoming.error}));
        return;
      }
      const response = new EventEmitter();
      response.statusCode = incoming.status || 200;
      response.headers = { 'content-type': incoming.type || 'image/jpeg', location: incoming.location };
      response.resume = () => {};
      callback(response);
      if (response.statusCode !== 200) return;
      response.emit('data', incoming.body || jpeg);
      response.emit(incoming.aborted ? 'aborted' : 'end');
    });
    return request;
  });
  async function request(address, method = 'GET') {
    const result = {
      writeHead(code, headers) { this.code = code; this.headers = headers; this.headersSent = true; },
      end(body) { this.body = body; },
    };
    await catalog.poster({method}, result, address);
    return result;
  }
  return { addresses, request };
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
  assert.deepEqual(addresses, [fallback]);
  t.mock.timers.tick(15 * 60 * 1000);
  addresses.length = 0;
  assert.equal((await request(primary)).code, 200);
  assert.deepEqual(addresses, [primary, mirror, fallback]);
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
  for (const addr of [fallback, primary+'?param=x',primary+'#x',primary.replace('/w200/', '/w200/../'),primary.replace('https:', 'http:'), 'https://other.invalid/a.jpg']) {
    assert.equal((await request(addr)).code,502);
  }
  assert.deepEqual(addresses, []);
  assert.equal((await request(primary)).code,502);
  assert.deepEqual(addresses, [primary, mirror, fallback]);
  addresses.length=0;
  const unrelated='https://images.metahub.space/poster/small/tt123/img';
  assert.equal((await request(unrelated)).code,502);
  assert.deepEqual(addresses,[unrelated]);
});

test('a truncated image or oversized response cannot become a successful poster', async t => {
  const {addresses,request} = posterFixture(t, address => address === primary ?
    {aborted:true} : address === mirror ? {body:Buffer.alloc(1024 * 1024 + 1)} : {body:Buffer.from('not an image')});
  const response = await request(primary);
  assert.equal(response.code,502);
  assert.deepEqual(addresses, [primary, mirror, fallback]);
});

test('the poster deadline also covers stalled DNS or TLS before a response', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: Date.now()});
  const {addresses,request} = posterFixture(t, address => address === primary ? {stall:true} : {});
  const pending = request(primary);
  await Promise.resolve();
  t.mock.timers.tick(4001);
  assert.equal((await pending).code, 200);
  assert.deepEqual(addresses, [primary, mirror]);
});

test('a delayed host is still tried when both alternatives are unavailable', async t => {
  let first = true;
  const {addresses,request} = posterFixture(t, address => {
    if (first) return address === primary ? {error:'ECONNREFUSED'} : {};
    return address === primary ? {} : {status:503};
  });
  assert.equal((await request(primary)).code, 200);
  assert.deepEqual(addresses,[primary,mirror]);
  first=false;
  addresses.length=0;
  assert.equal((await request(primary)).code, 200);
  assert.deepEqual(addresses,[mirror,fallback,primary]);
});

test('valid PNG and WebP artwork is served directly, including non-TMDB catalogs', async t => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
  const webp = Buffer.from('52494646100000005745425056503820','hex');
  const {addresses,request} = posterFixture(t, address => address === primary ?
    {type:'image/png; charset=binary', body:png} : {type:'image/webp',body:webp});
  const external='https://images.metahub.space/poster/small/tt123/img';
  assert.deepEqual((await request(primary)).body, png);
  assert.deepEqual((await request(external)).body,webp);
  assert.deepEqual(addresses,[primary,external]);
});
