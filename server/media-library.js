'use strict';
// Jellyfin and Emby share the MediaBrowser protocol. Only an explicit login
// selects a host. No server-supplied URLs or redirects receive the user's token.
var http = require('http'), https = require('https'), url = require('url');
var crypto = require('crypto'), core = require('./core');
var libraryInfo = require('./online-info').library;
var providers = {jellyfin:'Jellyfin', emby:'Emby'};
function name(provider) {
  if (provider !== 'jellyfin' && provider !== 'emby') throw new Error('Неизвестная медиатека');
  return providers[provider];
}
function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function validId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}
function address(input) {
  if (typeof input !== 'string' || input.length > 512 || !/^https?:\/\//i.test(input.trim()) ||
      /[\s\\?#@\x00-\x1f]/.test(input.trim())) throw new Error('Введите адрес медиатеки без логина, пароля и параметров');
  var base;
  try { base = core.validBase(input); }
  catch (_) { throw new Error('Проверьте адрес медиатеки'); }
  var parsed = url.parse(base);
  if ((parsed.port && (Number(parsed.port) < 1 || Number(parsed.port) > 65535)) ||
      !/^\/[a-z0-9._~\/-]*$/i.test(parsed.pathname) || /\/{2}|\/\.{1,2}(?:\/|$)/.test(parsed.pathname))
    throw new Error('Проверьте адрес медиатеки');
  return base;
}
function key(value) {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0,12);
}
function headers(account) {
  var auth = 'MediaBrowser Client="VolKino", Device="VolKino", DeviceId="' + account.deviceId + '", Version="1.0.0"';
  if (account.token) auth += ', Token="' + account.token + '"';
  var result = {'Accept-Encoding':'identity', 'X-Emby-Authorization':auth};
  if (account.provider === 'jellyfin') result.Authorization = auth;
  else if (account.token) result['X-Emby-Token'] = account.token;
  return result;
}
function remote(account, endpoint, method, extra, callback) {
  var u = url.parse(account.api + endpoint);
  return (u.protocol === 'https:' ? https : http).request({
    protocol:u.protocol, hostname:u.hostname, port:u.port, path:u.path, method:method,
    ecdhCurve:'auto',
    headers:Object.assign(headers(account),extra)
  },callback);
}
function api(account, endpoint, body) {
  var label = name(account.provider);
  return new Promise(function (resolve,reject) {
    var settled = false, extra = {Accept:'application/json'}, payload = body ? JSON.stringify(body) : null;
    if (payload) {
      extra['Content-Type'] = 'application/json';
      extra['Content-Length'] = Buffer.byteLength(payload);
    }
    var request = remote(account,endpoint,payload ? 'POST':'GET',extra,function (response) {
      response.on('error',function () { fail('Ответ сервера прерван.'); });
      response.on('aborted',function () { fail('Ответ сервера прерван.'); });
      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        if (response.statusCode === 401 || response.statusCode === 403)
          return fail(account.token ? 'Доступ запрещён. Проверьте права и войдите снова.' : 'Проверьте логин и пароль.');
        return fail('Сервер ответил HTTP ' + response.statusCode + '. Проверьте адрес медиатеки.');
      }
      var length=0, chunks=[];
      response.on('data',function (chunk) {
        if (settled) return;
        length+=chunk.length;
        if (length>6*1024*1024) return fail('Сервер вернул слишком большой ответ.');
        chunks.push(chunk);
      });
      response.on('end',function () {
        if (settled) return;
        settled=true;
        clearTimeout(timer);
        try { resolve(length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); }
        catch (_) { reject(new Error(label + '. Ответ не распознан. Проверьте адрес сервера.')); }
      });
    });
    function fail(message) {
      if (settled) return;
      settled=true;
      clearTimeout(timer);
      reject(new Error(label + '. ' + message));
      request.destroy();
    }
    var timer = setTimeout(function () { fail('Сервер не ответил вовремя.'); },12000);
    request.on('error',function () { fail('Не удалось подключиться. Проверьте адрес и соединение.'); });
    request.end(payload);
  });
}
function playable(item) {
  return item && validId(item.Id) && item.LocationType !== 'Virtual' && !item.IsPlaceHolder &&
    (!item.PlayAccess || item.PlayAccess === 'Full') && !!text(item.Name,500);
}
function mapFile(item, episode) {
  var season = Number(item.ParentIndexNumber) || 0;
  var ordinal = Number(item.IndexNumber) || 0;
  var path = text(item.Name,500).replace(/[\/\\]/g,' — ');
  if (episode) path = (season ? 'Сезон ' + season : 'Спецвыпуски') + '/' +
    (ordinal ? 'Серия ' + ordinal + ' · ' : '') + path;
  // Item IDs survive library reordering and fit the numeric Android bridge.
  var file = {id:parseInt(key(item.Id),16) + 1, path:path, length:0};
  if (episode) file.season = season;
  return file;
}
function create(options) {
  var grants = new Map(), cache = new Map(), busy = Object.create(null);
  function current(provider) {
    name(provider);
    return options.getAccounts()[provider];
  }
  function status() {
    var result = {};
    Object.keys(providers).forEach(function (provider) {
      var account=current(provider);
      if (account) result[provider]={address:account.address,username:account.username};
    });
    return result;
  }
  function change(provider,value) {
    var next = Object.assign({},options.getAccounts());
    if (value) next[provider] = value;
    else delete next[provider];
    options.saveAccounts(next);
    cache.clear();
    grants.forEach(function (grant,id) {
      if (grant.account.provider === provider) grants.delete(id);
    });
  }
  function connect(data) {
    var provider = data.provider, label = name(provider), base = address(data.address);
    if (current(provider) || busy[provider]) throw new Error('Сначала отключите текущую медиатеку ' + label);
    var username = text(data.username,128), password = data.password;
    if (!username || typeof data.username !== 'string' || data.username.trim().length > 128 ||
        typeof password !== 'string' || password.length > 1024) throw new Error('Проверьте логин и пароль');
    var account = {provider:provider,address:base,username:username,deviceId:crypto.randomBytes(16).toString('hex'),
      api:base + (provider === 'emby' && !/\/emby$/i.test(base) ? '/emby' : '')};
    busy[provider]=true;
    return api(account,'/Users/AuthenticateByName',{Username:username,Pw:password}).then(function (reply) {
      if (!reply || !reply.User || !validId(reply.User.Id) || typeof reply.AccessToken !== 'string' ||
          !/^[a-zA-Z0-9._~+\/=:-]{1,2048}$/.test(reply.AccessToken))
        throw new Error(label + '. Не удалось получить сессию у сервера.');
      account.userId = reply.User.Id;
      account.token = reply.AccessToken;
      account.scope = key(JSON.stringify([provider, base, reply.ServerId || '', account.userId]));
      change(provider,account);
      return {libraries:status()};
    }).then(function (result) { delete busy[provider]; return result; },
      function (error) { delete busy[provider]; throw error; });
  }
  function disconnect(data) {
    var provider=data.provider, account=current(provider);
    if (!account) throw new Error('Медиатека не подключена');
    change(provider,null);
    return api(account,'/Sessions/Logout',{}).then(function () { return {libraries:status()}; },
      function () { return {libraries:status(),warning:'Данные удалены на устройстве. Завершите сессию на сервере медиатеки.'}; });
  }
  function active(provider) {
    var account=current(provider);
    if (!account) throw new Error('Подключите ' + name(provider) + ' в настройках.');
    return account;
  }
  function search(provider,query) {
    var account=active(provider);
    var params = '?Recursive=true&IncludeItemTypes=Movie,Series,Video&Limit=20&Fields=Overview&EnableImages=false&EnableTotalRecordCount=false';
    params += query ? '&SearchTerm=' + encodeURIComponent(query) : '&SortBy=DateCreated&SortOrder=Descending';
    return api(account,'/Users/'+account.userId+'/Items'+params).then(function (data) {
      if (!data || !Array.isArray(data.Items)) throw new Error('Получен некорректный список видео.');
      if (current(provider) !== account) throw new Error('Медиатека отключена.');
      return {results:data.Items.filter(function (item) {
        return playable(item) && ['Movie','Series','Video'].indexOf(item.Type) >= 0;
      }).slice(0,20).map(function (item) {
        return {id:account.scope + '.' + item.Id,title:text(item.Name,500),type:item.Type==='Series'?'tv':'movie',
          year:String(item.ProductionYear || '').slice(0,4),description:text(item.Overview,360)};
      })};
    });
  }
  function load(provider, id) {
    var account=active(provider), parts=String(id).split('.');
    if (parts.length!==2 || parts[0]!==account.scope || !validId(parts[1]))
      throw new Error('Откройте видео из подключённой медиатеки ' + name(provider) + '.');
    var cached=cache.get(id);
    if (cached && cached.account===account && Date.now()-cached.time<60000) return Promise.resolve(cached);
    var itemId=parts[1];
    return api(account,'/Users/'+account.userId+'/Items/'+itemId).then(function (item) {
      if (!playable(item) || item.Id!==itemId || ['Movie','Series','Video'].indexOf(item.Type) < 0)
        throw new Error('Это видео недоступно в медиатеке.');
      var isSeries=item.Type==='Series';
      var request=isSeries ? api(account,'/Shows/'+itemId+'/Episodes?UserId='+account.userId+'&Limit=2000&EnableImages=false&IsMissing=false') :
        Promise.resolve({Items:[item]});
      return request.then(function (data) {
        if (!data || !Array.isArray(data.Items)) throw new Error('Сервер не вернул список файлов.');
        if (current(provider) !== account) throw new Error('Медиатека отключена.');
        var ids=new Map(), files=[];
        data.Items.filter(playable).slice(0,2000).forEach(function (entry) {
          if (isSeries && entry.Type!=='Episode') return;
          var file=mapFile(entry,isSeries);
          if (ids.has(file.id)) return;
          ids.set(file.id,entry.Id);
          files.push(file);
        });
        if (!files.length) throw new Error('Нет доступных видео для этого аккаунта.');
        var providers=item.ProviderIds || {};
        var titleKey=/^tt\d{1,12}$/.test(providers.Imdb) ? 'imdb:'+providers.Imdb :
          /^[1-9]\d{0,11}$/.test(providers.Tmdb) ? 'tmdb:'+(isSeries?'tv:':'movie:')+providers.Tmdb : '';
        var info = {account:account,ids:ids,post:{title:text(item.Name,500),isSeries:isSeries,files:files,
          titleKey:titleKey, originalTitle:text(item.OriginalTitle,180), info:libraryInfo(item),
          year:/^\d{4}$/.test(item.ProductionYear) ? String(item.ProductionYear) : ''},time:Date.now()};
        if (cache.size >= 8) cache.delete(cache.keys().next().value);
        cache.set(id,info);
        return info;
      });
    });
  }
  function post(provider,id) { return load(provider,id).then(function (info) { return info.post; }); }
  function grant(provider,id,fileId,quality) {
    if (quality !== undefined && quality !== 0) throw new Error('Медиатека передаёт видео в исходном качестве.');
    return load(provider,id).then(function (info) {
      var itemId=info.ids.get(fileId);
      if (!itemId || current(provider)!==info.account) throw new Error('Файл не найден в медиатеке.');
      var token=crypto.randomBytes(24).toString('hex');
      if (grants.size>=48) grants.delete(grants.keys().next().value);
      grants.set(token,{account:info.account,itemId:itemId,expires:Date.now()+4*3600000});
      return {url:'/online-stream/library/'+token};
    });
  }
  function stream(req,res,token) {
    var grant=grants.get(token);
    if (!grant || grant.expires < Date.now() || current(grant.account.provider)!==grant.account) {
      grants.delete(token); res.writeHead(410); res.end(); return;
    }
    if (req.method!=='GET' && req.method!=='HEAD') { res.writeHead(405); res.end(); return; }
    if (req.headers.range && !/^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/.test(req.headers.range)) {
      res.writeHead(416); res.end(); return;
    }
    var extra = {};
    if (req.headers.range) extra.Range=req.headers.range;
    var request=remote(grant.account,'/Videos/'+grant.itemId+'/stream?Static=true',req.method,extra,function (up) {
      up.on('error',fail); up.on('aborted',fail);
      if (res.finished || res.destroyed) { up.destroy(); return; }
      if (up.statusCode!==200 && up.statusCode!==206 && up.statusCode!==416 ||
          up.statusCode!==416 && !/^(video\/[a-z0-9.+-]+|application\/(?:octet-stream|x-matroska|mp4))(?:\s*;|$)/i.test(up.headers['content-type'] || '') ||
          up.statusCode===206 && !/^bytes \d+-\d+\/(?:\d+|\*)$/.test(up.headers['content-range'] || '')) {
        up.destroy(); fail(); return;
      }
      var out={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
      ['content-type','content-length','content-range','accept-ranges'].forEach(function (header) {
        if (up.headers[header]) out[header]=up.headers[header];
      });
      res.writeHead(up.statusCode,out);
      if (req.method==='HEAD') { up.resume(); res.end(); }
      else up.pipe(res);
    });
    function fail() {
      if (res.destroyed || res.finished) return;
      if (res.headersSent) res.destroy();
      else { res.writeHead(502); res.end(); }
    }
    request.on('error',fail);
    request.setTimeout(45000,function () { request.destroy(); fail(); });
    res.on('close',function () { request.destroy(); });
    request.end();
  }
  return {status:status,connect:connect,disconnect:disconnect,search:search,post:post,grant:grant,stream:stream};
}
module.exports = {create:create};
