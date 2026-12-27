'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawn} = require('node:child_process');
const {create} = require('../server/media-library');

async function listen(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port;
}

async function fixture(t) {
  const state = { calls: [], accounts: {}, token: 'internal-auth', user: 'user77', password:'private-login' };
  const movie = {Id:'movie4',Type:'Movie',Name:'Demo',Overview:'Description',ProductionYear:2024,
    CommunityRating:8.1,CriticRating:78,Genres:['Fantasy']};
  const series = {Id:'tv7',Type:'Series',Name:'Show'};
  const episode = {Type:'Episode',ParentIndexNumber:2,IndexNumber:4,Id:'ep20',Name:'Pilot'};
  state.address = await listen(t, async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const url = new URL(req.url,'http://localhost');
    const endpoint = url.pathname.replace(/^\/(base|emby)/, '');
    state.calls.push({url, method:req.method, body:data, headers:req.headers});
    const json = reply => {res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(reply));};
    if (endpoint === '/Users/AuthenticateByName') {
      if (state.redirect) { res.writeHead(302,{Location:'/redirected'}); return res.end(); }
      if (JSON.parse(data).Pw !== state.password) { res.writeHead(401); return res.end('Not authorized'); }
      return json({AccessToken: state.token, User:{Id:state.user}, ServerId:'server1'});
    }
    if (!req.headers['x-emby-authorization']?.includes('Token="'+state.token+'"')) {
      res.writeHead(403); return res.end();
    }
    if (endpoint === '/Sessions/Logout') {
      res.writeHead(state.failLogout ? 500 : 204);
      return res.end();
    }
    if (endpoint === '/Users/'+state.user+'/Items') {
      return json({Items:[movie, series, { ...movie, Id:'hidden', PlayAccess:'None' },
        { ...movie, Id:'ghost', LocationType:'Virtual' }, { ...movie, Id:'path/invalid' }]});
    }
    if (endpoint.endsWith('/Items/movie4')) return json(movie);
    if (endpoint.endsWith('/Items/tv7')) return json(series);
    if (endpoint === '/Shows/tv7/Episodes') return json({Items:[
      episode,{...episode, Id:'ep1', ParentIndexNumber:0, Name:'Special'},
      {...episode, Id:'ep2', IsPlaceHolder:true},{...episode, Id:'ep3', PlayAccess:'None'},
    ]});
    if (endpoint === '/Videos/ep20/stream' || endpoint === '/Videos/movie4/stream') {
      if (state.redirect) { res.writeHead(302,{Location:'/redirected'}); return res.end(); }
      if (state.invalidMedia) { res.writeHead(200,{'Content-Type':'text/html'}); return res.end('<b>Login</b>'); }
      const headers = {'Content-Type':'video/mp4','Accept-Ranges':'bytes','Set-Cookie':'token='+state.token};
      if (req.headers.range) {
        res.writeHead(206,{...headers,'Content-Range':'bytes 2-5/8','Content-Length':'4'});
        return res.end('cdef');
      }
      res.writeHead(200,{...headers,'Content-Length':'8'}); return res.end('abcdefgh');
    }
    res.writeHead(404); res.end();
  });
  state.credentials = provider => ({
    provider, address:state.address+(provider==='emby'?'/emby/':'/base/'), username:'Viewer', password:state.password,
  });
  state.client = create({getAccounts:()=>state.accounts,saveAccounts: next=>{state.accounts=next;}});
  return state;
}

for (const provider of ['jellyfin','emby']) test(provider+' logs in, finds series and serves private media through expiring local grants',async t=>{
  const f=await fixture(t), client=f.client;
  const credentials=f.credentials(provider);
  const {libraries}=await client.connect(credentials);
  assert.deepEqual(libraries[provider],{username:'Viewer',address:credentials.address.slice(0,-1)});
  assert.equal(JSON.stringify(libraries).includes(f.token),false);
  assert.equal(JSON.stringify(f.accounts).includes(f.password),false);
  assert.deepEqual(JSON.parse(f.calls[0].body), {Username:'Viewer',Pw:f.password});
  assert.ok(f.calls[0].url.pathname.startsWith(provider==='emby'?'/emby/Users/':'/base/Users/'));
  assert.throws(()=>client.connect(credentials),/отключите/);
  const {results}=await client.search(provider,'Test & сериал');
  assert.equal(f.calls[1].url.searchParams.get('SearchTerm'),'Test & сериал');
  assert.deepEqual(results.map(item=>item.type),['movie','tv']);
  assert.equal(results[0].description,'Description');
  assert.equal(JSON.stringify(results).includes(f.token),false);
  if (provider==='jellyfin') assert.ok(f.calls[1].headers.authorization.includes(f.token));
  else assert.equal(f.calls[1].headers['x-emby-token'],f.token);
  const movie=await client.post(provider,results[0].id);
  assert.deepEqual(movie.info.ratings,[{name:'Зрители',value:8.1,scale:10},{name:'Критики',value:78,scale:100}]);
  assert.deepEqual(movie.info.facts,[{label:'Жанры',value:'Fantasy'}]);
  assert.equal(movie.isSeries,false);
  assert.equal(movie.files.length,1);
  const id=results[1].id;
  const post=await client.post(provider,id);
  assert.deepEqual(post.files.map(file=>file.season),[2,0]);
  assert.equal(post.files[0].path,'Сезон 2/Серия 4 · Pilot');
  const fileId=post.files[0].id;
  assert.ok(Number.isSafeInteger(fileId) && fileId > 2**32);
  await assert.rejects(client.grant(provider,id,fileId+1),/Файл не найден/);
  const {url}=await client.grant(provider,id,fileId,0);
  assert.match(url,/^\/online-stream\/library\/[0-9a-f]{48}$/);
  const base=await listen(t, (req,res)=>client.stream(req,res,req.url.split('/').pop()));
  const playable=base+url;
  const head=await fetch(playable,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-length'),'8');
  const range=await fetch(playable,{headers:{Range:'bytes=2-5'}});
  assert.equal(range.status,206);
  assert.equal(range.headers.get('content-range'),'bytes 2-5/8');
  assert.equal(await range.text(),'cdef');
  assert.equal(range.headers.get('set-cookie'),null);
  const last=f.calls.at(-1);
  assert.equal(last.url.search,'?Static=true');
  assert.equal(last.headers.range,'bytes=2-5');
  assert.ok(f.calls.slice(1).every(call => !call.body.includes(f.password) && !call.url.href.includes(f.token)));
  assert.equal((await fetch(playable,{headers:{Range:'bytes=1-3,5-7'}})).status,416);
  f.redirect=true;
  assert.equal((await fetch(playable)).status,502);
  assert.ok(!f.calls.some(call=>call.url.pathname.includes('redirected')));
  f.redirect=false;
  f.invalidMedia=true;
  assert.equal((await fetch(playable)).status,502);
  await client.disconnect({provider});
  assert.equal((await fetch(playable)).status,410);
  assert.throws(()=>client.post(provider,id),/Подключите/);
  await client.connect(credentials);
  assert.equal((await client.post(provider,id)).files[0].id,fileId);
  await client.disconnect({provider});
  f.user='another';
  await client.connect(credentials);
  assert.throws(()=>client.post(provider,id),/подключённой/);
});

test('media library validation, unsuccessful logins and redirects never create sessions', async t=>{
  const f=await fixture(t), credentials=f.credentials('jellyfin');
  for(const address of ['ftp://remote','https://user:passwd@host','http://host/?k=v','http://host/a#x',
    'http://host:88888','https://host/../movies','http://host/path\\evil','https://host/'+ 'x'.repeat(460)+'%'])
    assert.throws(()=>f.client.connect({...credentials,address}),/адрес/);
  assert.throws(()=>f.client.connect({...credentials,provider:'unknown'}),/Неизвестная/);
  assert.equal(f.calls.length,0);
  await assert.rejects(f.client.connect({...credentials,password:'incorrect'}),/логин и пароль/);
  f.redirect=true;
  await assert.rejects(f.client.connect(credentials),/HTTP 302/);
  assert.equal(f.calls.length,2);
  assert.deepEqual(f.client.status(),{});
  f.redirect=false;
  f.token='invalid\nheader';
  await assert.rejects(f.client.connect(credentials),/сессию/);
  assert.deepEqual(f.accounts,{});
});

test('both accounts coexist, logout clears local access even if remote logout fails',async t=>{
  const f=await fixture(t);
  await Promise.all(['jellyfin','emby'].map(p=>f.client.connect(f.credentials(p))));
  const jelly=(await f.client.search('jellyfin','')).results[0].id;
  const emby=(await f.client.search('emby','')).results[0].id;
  assert.notEqual(jelly,emby);
  assert.throws(()=>f.client.post('emby',jelly),/медиатеки/);
  f.failLogout=true;
  const result=await f.client.disconnect({provider:'emby'});
  assert.ok(result.warning);
  assert.deepEqual(Object.keys(result.libraries),['jellyfin']);
  assert.equal((await f.client.post('jellyfin',jelly)).title,'Demo');
});

test('helper protects media APIs, never discloses credentials and ignores forged session settings',async t=>{
  const f=await fixture(t);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'volkino-library-'));
  const cfg=path.join(dir,'config.json');
  fs.writeFileSync(cfg,JSON.stringify({torrserverMode:'external'}));
  const child=spawn(process.execPath,['server/index.js'],{env:{...process.env,PORT:'0',HOST:'127.0.0.1',TW_CONFIG:cfg},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{
    if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const line=String((await once(child.stdout,'data'))[0]);
  const base=line.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const address=base+'/api/';
  const token=(await (await fetch(address+'session')).json()).token;
  const call=async(route,data)=>fetch(address+route,{
    headers:{'X-App-Token':token,'Content-Type':'application/json'},
    method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,
  });
  for (const route of ['online/search?provider=emby','online/post','online/play','libraries/connect','libraries/disconnect'])
    assert.equal((await fetch(address+route)).status,403);
  const credentials=f.credentials('jellyfin');
  assert.equal((await call('libraries/connect',credentials)).status,200);
  const publicConfig=await (await call('config',{seekStep:60,mediaAccounts:{},libraries:{}})).json();
  assert.equal(publicConfig.mediaAccounts,undefined);
  assert.equal(publicConfig.libraries.jellyfin.username,'Viewer');
  assert.equal(JSON.stringify(publicConfig).includes(f.token),false);
  const persisted=fs.readFileSync(cfg,'utf8');
  assert.ok(!persisted.includes(f.password) && persisted.includes(f.token));
  assert.equal(fs.statSync(cfg).mode & 0o777,0o600);
  for (const query of ['provider=unknown','provider=jellyfin&q=https://example.org','provider=archive&q=magnet:foo'])
    assert.equal((await call('online/search?'+query)).status,400);
  const {results}=await (await call('online/search?provider=jellyfin&q=demo')).json();
  const id=results[0].id;
  const {files}=await (await call('online/post?provider=jellyfin&id='+id)).json();
  const play={provider:'jellyfin',id,fileId:files[0].id};
  assert.equal((await call('online/play',{...play,fileId:'3'})).status,400);
  const grant=await (await call('online/play',play)).json();
  assert.equal(await (await fetch(base+grant.url)).text(),'abcdefgh');
  assert.equal((await call('libraries/disconnect',{provider:'jellyfin'})).status,200);
  assert.equal((await fetch(base+grant.url)).status,410);
  assert.ok(!fs.readFileSync(cfg,'utf8').includes(f.token));
});
