'use strict';
// Node 8.12-compatible. Keep redirect policy, DNS checks and the total timeout
// on every hop, including DNS lookup, TLS negotiation and slow response bodies.
var http = require('http'), https = require('https'), URL = require('url').URL;
var publicLookup = require('./filmix').publicLookup;
var sources = require('./poster-source'), checkImage = require('./poster-image');
var dataHosts = ['tmdb.cub.best', 'v3-cinemeta.strem.io', 'cinemeta-catalogs.strem.io', 'yts.lt', 'yts.gg', 'yts.pw'];
function allowedData(u) {
  return u.protocol === 'https:' && !u.auth && !u.username && !u.password && !u.hash &&
    dataHosts.indexOf(u.hostname) >= 0 && (!u.port || u.port === '443');
}
function allowedPoster(u) { return !!sources.publicSource(u.href); }
function get(address, validate, maxSize, redirects, deadline, headers) {
  return new Promise(function (resolve, reject) {
    var u = new URL(address);
    if (!validate(u)) return reject(new Error('Недопустимый адрес источника'));
    var timer, req, finished = false;
    function fail(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      error.upstreamHost = u.hostname;
      reject(error);
      if (req) req.destroy();
    }
    function timeout() {
      var error = new Error('Источник не ответил вовремя');
      error.code = 'ETIMEDOUT';
      fail(error);
    }
    if (deadline <= Date.now()) return timeout();
    // Node 8 requires get(options, callback) and defaults to P-256 only. Let
    // TLS negotiate a supported curve without disabling certificate checks.
    var options = {
      protocol:u.protocol, hostname:u.hostname, path:u.pathname + u.search,
      headers:headers, lookup:publicLookup, agent:false, ecdhCurve:'auto', rejectUnauthorized:true
    };
    req = (u.protocol === 'https:' ? https : http).get(options, function (res) {
      res.on('error', fail);
      res.on('aborted', function () { fail(new Error('Ответ источника прерван')); });
      if (finished) return res.resume();
      if ([301,302,303,307,308].indexOf(res.statusCode) >= 0 && res.headers.location) {
        if (!redirects) return fail(new Error('Слишком много перенаправлений'));
        var next;
        try { next = new URL(res.headers.location, address).href; }
        catch (error) { return fail(error); }
        finished = true;
        clearTimeout(timer);
        req.destroy();
        return resolve(get(next, validate, maxSize, redirects - 1, deadline, headers));
      }
      if (res.statusCode !== 200) {
        var error = new Error('Источник ответил HTTP ' + res.statusCode);
        error.status = res.statusCode;
        error.retryAfter = res.headers['retry-after'];
        return fail(error);
      }
      var expected = Number(res.headers['content-length']);
      if (expected > maxSize) return fail(new Error('Ответ источника слишком большой'));
      var parts = [], size = 0;
      res.on('data', function (chunk) {
        if (finished) return;
        size += chunk.length;
        if (size > maxSize) return fail(new Error('Ответ источника слишком большой'));
        parts.push(chunk);
      });
      res.on('end', function () {
        if (finished) return;
        if (res.complete === false || isFinite(expected) && expected !== size) return fail(new Error('Неполный ответ источника'));
        finished = true;
        clearTimeout(timer);
        resolve({data:Buffer.concat(parts, size), type:String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase()});
      });
    });
    req.on('error', fail);
    timer = setTimeout(timeout, Math.max(1, deadline - Date.now()));
  });
}

async function json(address) {
  var result = await get(address, allowedData, 12 * 1024 * 1024, 3, Date.now() + 15000,
    {Accept:'application/json', 'User-Agent':'VolKino/1.0'});
  try { return JSON.parse(result.data.toString()); }
  catch (_) { throw new Error('Источник вернул некорректный JSON'); }
}

async function image(address, source, deadline, limited) {
  var initial = new URL(address);
  var proxy = initial.hostname === 'fxmlparsers.in.net' || initial.hostname === 'wsrv.nl';
  var headers = {Accept:'image/jpeg, image/png, image/webp', 'User-Agent':'VolKino/1.0', 'Accept-Encoding':'identity'};
  if (source.web) {
    headers.Origin = 'https://filmix.tv';
    headers.Referer = 'https://filmix.tv/';
  }
  function allowed(u) {
    if (limited && limited(u.hostname)) return false;
    if (source.filmixId) return sources.filmixAllowed(u.href, source.filmixId, initial);
    // Never accept a remote "wimg" parameter or redirect to another movie.
    if (proxy) return u.href === address && source.urls.indexOf(address) >= 0;
    var target = sources.publicSource(u.href);
    return !!target && target.key === source.key;
  }
  var redirects = proxy ? 0 : 3;
  return checkImage(await get(address, allowed, (source.filmixId ? 2 : 1) * 1024 * 1024, redirects, deadline, headers));
}

module.exports = {json:json, image:image, allowedData:allowedData, allowedPoster:allowedPoster};
