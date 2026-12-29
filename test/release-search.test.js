'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../server/release-search');

const movie = { q: 'The Matrix', title: 'Матрица', originalTitle: 'The Matrix', year: '1999', type: 'movie' };
const base = 'http://matrix.test:8090';
const auth = {username:'owner', password:'private'};
const settings = JSON.stringify({EnableRutorSearch:true});
const magnet = n => 'magnet:?xt=urn:btih:' + n.toString(16).padStart(40, 'a');
const title = 'Матрица / The Matrix (1999) 1080p';
const rutor = (n, seed, name = title) => ({Title:name, Magnet:magnet(n), Seed:seed, Tracker:'Rutor'});
const vilka = (...channels) => JSON.stringify({channels});
const channel = (n, seed, name = title) => ({title:name, stream_url:magnet(n)+'&tr=udp://tracker', description:'Раздают: '+seed});
function build(request, config = {}, now) {
  return create({config:{searchProvider:'vilkadb', ...config}, base, auth, request, now});
}

test('both title spellings and both providers are combined by info hash before sorting', async () => {
  const calls = [];
  const search = build(async (url, path, body, credentials, timeout, absolute) => {
    calls.push({url,path,body,credentials,timeout,absolute});
    if (path === '/settings') return settings;
    if (url !== base) return vilka(null, channel(1, 11), channel(2, 5), channel(4, 45, 'Матрица (2010)'));
    return JSON.stringify([null, rutor(1, 3), rutor(3, 7), rutor(5, 20, 'Матрица [S02] (1999)')]);
  });
  const full = await search(movie);
  assert.equal(calls.length, 5);
  assert.equal(calls.filter(r=>r.path==='/settings').length, 1);
  assert.equal(calls.filter(r=>decodeURI(r.path).endsWith('Матрица')).length, 2);
  assert.ok(calls.every(r=>r.absolute && r.timeout<=5500));
  assert.ok(calls.filter(r=>r.url===base).every(r=>r.credentials===auth));
  assert.ok(calls.filter(r=>r.url!==base).every(r=>r.url.startsWith('https://') && !r.credentials));
  assert.deepEqual(full.results.map(item=>item.seeders), [11,7,5]);
  assert.equal(full.provider, 'Rutor + VilkaDB');
  assert.match(full.results[0].magnet,/&tr=/);
  assert.equal(full.notice,undefined);
  await search(movie);
  assert.equal(calls.length,5);
});

test('a fast index is visible while the same lookup waits for VilkaDB, including concurrent clients', async () => {
  let finish, requests=0;
  const other = new Promise(resolve=>{finish=resolve;});
  const find = build(async (url,path) => {
    requests++;
    if (path === '/settings') return settings;
    if (url === base) return JSON.stringify([rutor(1,3)]);
    return other;
  });
  const preview = await find({q:'Матрица',preview:'1'});
  assert.equal(preview.pending,true);
  assert.equal(preview.results.length,1);
  const complete = find({q:'Матрица',wait:'1'});
  const another = find({q:'Матрица'});
  finish(vilka(channel(2,7)));
  const results = await complete;
  assert.equal(results.pending,undefined);
  assert.deepEqual(results.results.map(row=>row.seeders),[7,3]);
  assert.deepEqual(await another,results);
  assert.deepEqual(await find({q:'Матрица',wait:'1'}),results);
  assert.equal(requests,3);
});

test('a failed gateway or malformed page is retried once and never hides a working Rutor', async () => {
  let attempts=0;
  const find = build(async (url,path) => {
    if (path==='/settings') return settings;
    if (url===base) return JSON.stringify([rutor(1,11)]);
    attempts++;
    if (attempts===1) throw Object.assign(new Error('secret'),{status:502});
    return '<html>error</html>';
  });
  const result = await find({q:'Матрица'});
  assert.equal(attempts,2);
  assert.equal(result.results.length,1);
  assert.equal(result.partial,true);
  assert.match(result.notice,/VilkaDB/);
  assert.doesNotMatch(JSON.stringify(result),/secret|html|502/);
});

test('a transient upstream failure recovers without manual retry', async () => {
  let count=0;
  const find=build(async () => {
    if (++count===1) throw new Error('ECONNRESET');
    return vilka(channel(1,1));
  }, {searchProvider:'vilka-only'});
  assert.equal((await find({q:'Film'})).results.length,1);
  assert.equal(count,2);
});

test('cached hits survive an outage, expire, and never cross the title, year, type or free-text boundary', async () => {
  let time=0, online=true;
  const find=build(async (url,path) => {
    if (!online) throw Object.assign(new Error('offline'),{status:403});
    if (path==='/settings') return settings;
    return url===base ? '[]' : vilka(channel(1,1));
  }, {}, () => time);
  const fresh=await find(movie);
  online=false;
  time=60000;
  const preview=await find({...movie,preview:'1'});
  assert.equal(preview.pending,true);
  assert.equal(preview.stale,true);
  const stale=await find({...movie,wait:'1'});
  assert.equal(stale.stale,true);
  assert.deepEqual(stale.results,fresh.results);
  for (const q of [{...movie,year:'2026'},{...movie,type:'tv'},{q:'The Matrix'},{...movie,title:'Другое'}]) {
    const result=await find(q);
    assert.equal(result.results.length,0);
    assert.equal(result.unavailable,true);
  }
  time=7*60*60*1000;
  const expired=await find(movie);
  assert.equal(expired.results.length,0);
  assert.equal(expired.unavailable,true);
});

test('a disabled Rutor index is never enabled implicitly and a valid empty result is not a failure', async () => {
  const calls=[];
  const find=build(async (url,path,body)=>{
    calls.push([path,body]);
    if (path==='/settings') return JSON.stringify({EnableRutorSearch:false});
    return vilka();
  });
  const result=await find({q:'Нет раздач'});
  assert.equal(result.unavailable,false);
  assert.equal(result.partial,undefined);
  assert.equal(result.results.length,0);
  assert.deepEqual(calls.filter(c=>c[1]),[['/settings',{action:'get'}]]);
  assert.equal(calls.length,2);
});

test('explicit search sources stay isolated and do not send queries to the public portal', async () => {
  for (const mode of ['torrserver','torznab','jacred']) {
    const requests=[];
    const find=build(async (url,path,body,credentials)=>{
      requests.push({url,path,credentials});
      if (path==='/settings') return JSON.stringify({EnableTorznabSearch:true, EnableRutorSearch:true});
      if (mode==='jacred') return JSON.stringify({Results:[rutor(1,4)]});
      return JSON.stringify([rutor(1,4)]);
    },{searchProvider:mode,jacredUrl:'https://private.test',jacredApiKey:'sensitive'});
    const result=await find({q:'Пример'});
    assert.equal(result.results.length,1);
    assert.ok(requests.every(r=>mode==='jacred'?r.url==='https://private.test'&&!r.credentials:r.url===base));
    assert.doesNotMatch(JSON.stringify(result),/sensitive|private/);
    if (mode==='torznab') assert.ok(requests[1].path.startsWith('/torznab/'));
  }
});

test('title matching precedes the result cap, and explicit refresh replaces the cached list', async () => {
  const other=Array.from({length:165},(_,i)=>rutor(i, 99,'Другое (2024)'));
  let count=0;
  const find=build(async (url,path)=>{
    if (path==='/settings') return settings;
    return JSON.stringify([...other,rutor(999,++count)]);
  },{searchProvider:'torrserver'});
  const current=await find(movie);
  assert.equal(current.results.length,1);
  const refreshed=await find({...movie,refresh:'1'});
  assert.ok(refreshed.results[0].seeders>current.results[0].seeders);
});

test('a low-seed match with a confirmed year survives the per-source cap', async () => {
  const unknown = Array.from({length:150}, (_,i)=>rutor(i, 69, 'Матрица BDRip'));
  const find = build(async (url,path)=>path === '/settings' ? settings :
    JSON.stringify([...unknown, rutor(999, 2)]), {searchProvider:'torrserver'});
  const data = await find(movie);
  assert.equal(data.results.length,150);
  assert.equal(data.results[0].title,title);
});

test('a response too large to cache still invalidates the previous fresh copy',async () => {
  let count=0;
  const find=build(async () => ++count===1 ? vilka(channel(1,1)) :
    vilka(channel(2,5,'Large '+'a'.repeat(2*1024*1024))),{searchProvider:'vilka-only'});
  const q={q:'Матрица'};
  await find(q);
  assert.equal((await find({...q,preview:'1',refresh:'1'})).pending,true);
  await new Promise(resolve=>setImmediate(resolve));
  const final=await find({...q,wait:'1'});
  assert.equal(final.results[0].seeders,5);
});

test('invalid pasted links and empty queries never reach an upstream', () => {
  let calls=0;
  const search=build(async ()=>{calls++;return '[]';});
  for(const q of ['','a','https://private.test/?token=secret','magnet:?xt=urn:btih:abc','x'.repeat(161)])
    assert.throws(()=>search({q}),/название/);
  assert.equal(calls,0);
});

test('a failed refresh that finishes before the follow-up is flagged and does not extend stale lifetime',async () => {
  let clock=0, calls=0;
  const find=build(async () => {
    if (++calls===1) return vilka(channel(1,4));
    throw Object.assign(new Error('offline'),{status:403});
  },{searchProvider:'vilka-only'},()=>clock);
  const q={q:'Матрица'};
  await find(q);
  clock=100;
  const page=await find({...q,preview:'1',refresh:'1'});
  assert.equal(page.pending,true);
  await new Promise(resolve=>setImmediate(resolve));
  const final=await find({...q,wait:'1'});
  assert.equal(final.stale,true);
  assert.equal(calls,2);
  clock=6*60*60*1000+1;
  assert.equal((await find(q)).results.length,0);
});

test('a broken settings read is retried and cannot suppress valid VilkaDB releases', async () => {
  let attempts=0;
  const find=build(async (url,path)=>{
    if (path==='/settings') { attempts++; throw new Error('timeout'); }
    return vilka(channel(1,5));
  });
  const data=await find({q:'Матрица'});
  assert.equal(attempts,2);
  assert.equal(data.results.length,1);
  assert.match(data.notice,/Rutor/);
});

test('catalog decorations are not sent as title text, and a stopped optional index is skipped', async () => {
  const calls=[];
  const find=create({
    base, config:{searchProvider:'vilkadb'}, indexAvailable:()=>false,
    request:async (url,path)=>{
      calls.push(decodeURIComponent(path));
      return vilka(channel(1,5,'Пример / Сезон 1 (2026)'));
    },
  });
  const result=await find({title:'Пример (сериал)',q:'Пример (сериал)',type:'tv'});
  assert.equal(result.results.length,1);
  assert.deepEqual(calls, ['/VilkaDB/?id=tmdb&torr_only=1&torr=Пример']);
  assert.equal(result.partial,undefined);
});
