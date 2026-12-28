'use strict';
// Fixed third-party endpoints only; redirects are checked again before connecting.
var https=require('https'),URL=require('url');
function allowedData(u){return u.protocol==='https:'&&!u.auth&&!u.hash&&['tmdb.cub.best','v3-cinemeta.strem.io','cinemeta-catalogs.strem.io','yts.lt','yts.gg'].indexOf(u.hostname)>=0&&(!u.port||u.port==='443');}
function allowedPoster(u){
  if(u.protocol!=='https:'||u.auth||u.hash||u.search||u.port&&u.port!=='443')return false;
  if(u.hostname==='image.tmdb.org'||u.hostname==='imagetmdb.com')return /^\/t\/p\/w200\/[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(u.pathname);
  if(u.hostname==='images.metahub.space')return /^\/poster\/small\/tt\d{1,12}\/img$/.test(u.pathname);
  if(u.hostname==='yts.gg'||u.hostname==='img.yts.gg')return /^\/assets\/images\/movies\/[a-zA-Z0-9_-]+\/(small|medium|large)-cover\.(jpg|png|webp)$/.test(u.pathname);
  return false;
}
function get(address, validate, maxSize, redirects, deadline) {
  return new Promise(function (resolve, reject) {
    var u = URL.parse(address);
    if (!validate(u)) return reject(new Error('Недопустимый адрес источника'));
    var timer, req, finished = false;
    function fail(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(error);
      if (req) req.destroy();
    }
    function timeout() {
      var error = new Error('Источник не ответил вовремя');
      error.code = 'ETIMEDOUT';
      fail(error);
    }
    if (deadline && deadline <= Date.now()) return timeout();
    // Node 8 on webOS supports get(options, callback), not get(url, options, callback).
    u.headers = {Accept:'application/json, image/jpeg, image/png, image/webp','User-Agent':'VolKino/1.0'};
    req = https.get(u, function (res) {
      res.on('error', fail);
      res.on('aborted', function () { fail(new Error('Ответ источника прерван')); });
      if (finished) return res.resume();
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!redirects) return fail(new Error('Слишком много перенаправлений'));
        var next;
        try { next = URL.resolve(address, res.headers.location); }
        catch (error) { return fail(error); }
        finished = true;
        clearTimeout(timer);
        return resolve(get(next, validate, maxSize, redirects - 1, deadline));
      }
      if (res.statusCode !== 200) return fail(new Error('Источник ответил HTTP ' + res.statusCode));
      var parts = [], size = 0;
      res.on('data', function (chunk) {
        if (finished) return;
        size += chunk.length;
        if (size > maxSize) return fail(new Error('Ответ источника слишком большой'));
        parts.push(chunk);
      });
      res.on('end', function () {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve({data:Buffer.concat(parts), type:String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase()});
      });
    });
    req.on('error', fail);
    // Include DNS, TLS and all redirects in a poster attempt's time budget.
    if (deadline) timer = setTimeout(timeout, Math.max(1, deadline - Date.now()));
    else req.setTimeout(15000, timeout);
  });
}
function json(address){return get(address,allowedData,12*1024*1024,3).then(function(r){try{return JSON.parse(r.data.toString());}catch(_){throw new Error('Источник вернул некорректный JSON');}});}
var tmdbHost = 'https://image.tmdb.org';
var tmdbMirror = 'https://imagetmdb.com';
var vilkaImages = 'https://fxmlparsers.in.net/VilkaDB/?wimg=';
var retryAfter = Object.create(null);

function checkImage(result) {
  var data = result.data;
  if (result.type === 'image/jpeg' && data[0] === 255 && data[1] === 216 && data[2] === 255 ||
      result.type === 'image/png' && data.toString('hex', 0, 8) === '89504e470d0a1a0a' ||
      result.type === 'image/webp' && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP')
    return result;
  throw new Error('Некорректный формат постера');
}

async function loadPoster(address) {
  var u = URL.parse(address);
  if (!allowedPoster(u)) throw new Error('Недопустимый адрес постера');
  if (u.hostname !== 'image.tmdb.org' && u.hostname !== 'imagetmdb.com')
    return get(address, allowedPoster, 1024 * 1024, 3).then(checkImage);

  // Some TVs cannot connect to TMDB or negotiate TLS with its mirror.
  // Deprioritize failing hosts briefly across the whole row, but still try
  // them if the other sources fail. A missing poster is not a host outage.
  var hosts = u.hostname === 'image.tmdb.org' ? [tmdbHost, tmdbMirror] : [tmdbMirror, tmdbHost];
  hosts.push(vilkaImages);
  var ready = [], delayed = [];
  hosts.forEach(function (host) {
    (retryAfter[host] > Date.now() ? delayed : ready).push(host);
  });
  var lastError;
  for (var host of ready.concat(delayed)) {
    var proxy = host === vilkaImages;
    // Never expose VilkaDB's general URL parameter to the client or redirects.
    var url = proxy ? host + encodeURIComponent(tmdbHost + u.pathname) : host + u.pathname;
    var validate = proxy ? function (v) { return v.href === url; } : allowedPoster;
    try {
      var image = checkImage(await get(url, validate, 1024 * 1024, proxy ? 0 : 3, Date.now() + 4000));
      delete retryAfter[host];
      return image;
    } catch (error) {
      if (error.code) retryAfter[host] = Date.now() + 5 * 60 * 1000;
      lastError = error;
    }
  }
  throw lastError;
}

function poster(req, res, address) {
  return loadPoster(address).then(function (r) {
    res.writeHead(200, {'Content-Type':r.type,'Content-Length':r.data.length,'Cache-Control':'public, max-age=10800','X-Content-Type-Options':'nosniff'});
    res.end(req.method === 'HEAD' ? undefined : r.data);
  }).catch(function () {
    if (!res.headersSent) {
      res.writeHead(502, {'Content-Type':'text/plain; charset=utf-8'});
      res.end('Постер недоступен');
    }
  });
}
module.exports={json:json,poster:poster,allowedData:allowedData,allowedPoster:allowedPoster};
