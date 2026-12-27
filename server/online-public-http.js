'use strict';

var https = require('https');
var crypto = require('crypto');
var zlib = require('zlib');
var roots = require('tls').rootCertificates;
var URL = require('url').URL;
var publicLookup = require('./filmix').publicLookup;
var cultureRoot = require('./online-culture-root');
var oldRoots = !roots || !roots.some(function (pem) {
  return pem.replace(/\s/g, '') === cultureRoot.replace(/\s/g, '');
});
var BASE = '/online-stream/public/';
var PLAYLIST = 'application/vnd.apple.mpegurl';
var MAX_PLAYLIST = 512 * 1024;
var MAX_URIS = 4096;
var CACHE = /^cache(?:-cloud\d{1,3}|\d{1,3})?\.libria\.fun$/;
var ARCHIVE_CDN = /^(?:ia|dn)\d{3,8}\.(?:[a-z]{2}\.)?archive\.org$/;
var RESPONSE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function invalid() { return new Error('Недопустимый адрес источника видео'); }
function parse(value, base) {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\\\x00-\x1f]/.test(value)) throw invalid();
  var u;
  try { u = base ? new URL(value, base) : new URL(value); } catch (_) { throw invalid(); }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.port || u.href.length > 4096)
    throw invalid();
  return u;
}

function isPlaylist(value) {
  try {
    var u = parse(value);
    return u.hostname === 'cache.libria.fun' && /\.m3u8$/i.test(u.pathname);
  } catch (_) { return false; }
}

function permitted(kind, u, initial) {
  if (kind === 'culture-page') return u.hostname === 'www.culture.ru' && u.href === initial.href;
  if (kind === 'culture')
    return (u.hostname === 'video-playlist.culture.ru' && /\.m3u8$/.test(u.pathname)) ||
      (u.hostname === 'video-cnd.culture.ru' && /\.ts$/.test(u.pathname));
  if (kind === 'json')
    return (u.hostname === 'archive.org' || u.hostname === 'anilibria.top') &&
      u.hostname === initial.hostname && u.pathname === initial.pathname;
  if (kind === 'anilibria') return CACHE.test(u.hostname);
  if (kind !== 'archive' || (u.hostname !== 'archive.org' && !ARCHIVE_CDN.test(u.hostname))) return false;
  // The Archive redirects /download/ID/file.mp4 to a numbered /items/ shard.
  var match = /^\/(?:download|(?:\d{1,3}\/)?items)\/(.+\.mp4)$/i.exec(u.pathname);
  try { return !!match && decodeURIComponent(match[1]) === decodeURIComponent(initial.pathname.slice(10)); }
  catch (_) { return false; }
}

function collect(upstream, limit, timeout) {
  return new Promise(function (resolve, reject) {
    var chunks = [], size = 0, timer, source = upstream;
    function fail() {
      if (!chunks) return;
      chunks = null;
      clearTimeout(timer);
      reject(new Error('Ответ источника слишком большой или прерван'));
      upstream.destroy();
      if (source !== upstream) source.destroy();
    }
    upstream.on('error', fail);
    upstream.on('aborted', fail);
    if (timeout <= 0) return fail();
    timer = setTimeout(fail, timeout);
    if (upstream.headers['content-encoding'] === 'gzip') {
      source = zlib.createGunzip();
      source.on('error', fail);
      upstream.pipe(source);
    }
    source.on('data', function (part) {
      if (!chunks) return;
      size += part.length;
      if (size > limit) return fail();
      chunks.push(part);
    });
    source.on('end', function () {
      if (!chunks) return;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
      chunks = null;
    });
  });
}

function rewrite(body, address, session) {
  body = body.replace(/^\ufeff/, '');
  if (!/^#EXTM3U(?:\r?\n|$)/.test(body)) throw invalid();
  var uris = 0, lines = body.split(/\r?\n/, 16385);
  if (lines.length > 16384) throw new Error('Слишком большой плейлист');
  function child(uri) {
    // Repeated short paths also grow when replaced by local grant URLs.
    if (++uris > MAX_URIS) throw new Error('Слишком большой плейлист');
    var u = parse(uri, address);
    if (!permitted(session.source, u) || uri.indexOf('{$') >= 0) throw invalid();
    var suffix = /\.(m3u8|ts|mp4|m4s|vtt|aac|key|bin)$/i.exec(u.pathname);
    var key = crypto.createHash('sha256').update(session.token + '\n' + u.href).digest('hex').slice(0, 32) +
      (suffix ? suffix[0] : '.bin');
    // A digest is only a lookup key. Requests can never supply a destination.
    if (!session.children.has(key)) {
      if (session.children.size >= MAX_URIS || session.bytes + u.href.length > MAX_PLAYLIST * 2)
        throw new Error('Слишком большой плейлист');
      session.children.set(key, u.href);
      session.bytes += u.href.length;
    }
    return BASE + session.token + '/' + key;
  }
  return lines.map(function (raw) {
    var line = raw.trim();
    if (!line) return '';
    if (line[0] !== '#') return child(line);
    if (line.indexOf('#EXT') !== 0) return '';
    // Reject unhandled dynamic destinations rather than forwarding them.
    if (/^#EXT-X-(?:DEFINE|CONTENT-STEERING):/i.test(line)) throw invalid();
    if (session.source === 'culture' && /^#EXT-X-(?:KEY|SESSION-KEY|CUE|DATERANGE)/i.test(line)) throw invalid();
    line = line.replace(/\bURI\s*=\s*(?:"([^"]*)"|[^,]*)/gi, function (_, uri) {
      if (!uri) throw invalid();
      return 'URI="' + child(uri) + '"';
    });
    if (/https?:\/\//i.test(line)) throw invalid();
    return line;
  }).join('\n');
}

function create(options) {
  var request = options.request || https.request;
  var now = options.now || Date.now;
  var grants = new Map();
  var cultureHosts = new Set();

  function connect(u, method, range, control, timeout, kind, useRoot) {
    var headers = { 'User-Agent': 'VolKino/1.0', 'Accept-Encoding': kind === 'culture-page' ? 'gzip' : 'identity' };
    if (range) headers.Range = range;
    return new Promise(function (resolve, reject) {
      var params = {
        protocol: 'https:', hostname: u.hostname, path: u.pathname + u.search,
        // Node 8 defaults to P-256 only. AniLibria uses a P-384 certificate.
        ecdhCurve: 'auto',
        lookup: publicLookup, headers: headers, method: method, agent: false,
      };
      if (useRoot) params.ca = cultureRoot;
      var failed = false;
      var remote = request(params, function (upstream) {
        clearTimeout(timer);
        if (failed || control.closed) return upstream.destroy();
        control.cancel = function () { upstream.destroy(); };
        resolve(upstream);
      });
      function fail(cause) {
        // Destroying a timed-out socket can trigger a second error event.
        if (failed) return;
        failed = true;
        clearTimeout(timer);
        var error = new Error(cause && cause.code === 'ETIMEDOUT' ?
          'Источник видео не ответил вовремя' : 'Нет соединения с источником видео');
        if (cause) error.code = cause.code;
        reject(error);
        remote.destroy();
      }
      function timedOut() { fail({ code: 'ETIMEDOUT' }); }
      // Socket timeout alone does not cover a delayed DNS response.
      var timer = setTimeout(timedOut, Math.min(timeout, 15000));
      control.cancel = fail;
      remote.on('error', fail);
      remote.setTimeout(45000, timedOut);
      remote.end();
    });
  }

  async function open(address, kind, method, range, control, deadline) {
    // Redirects and buffered responses share the same budget. A playing
    // video continues under the socket inactivity timeout.
    var initial = parse(address), u = initial, retried = false;
    deadline = deadline || now() + 20000;
    for (var count = 0; count <= 4; count++) {
      if (control.closed || !permitted(kind, u, initial)) throw invalid();
      var remaining = deadline - now();
      if (remaining <= 0) throw new Error('Источник видео не ответил вовремя');
      var culture = kind === 'culture' || kind === 'culture-page';
      var useRoot = culture && cultureHosts.has(u.hostname);
      try {
        var upstream = await connect(u, method, range, control, remaining, kind, useRoot);
      } catch (error) {
        // Node 8 predates GlobalSign R46. Use only that root, only for a
        // validated Culture host and only after its normal trust store fails.
        if (culture && oldRoots && !useRoot &&
            /^(?:SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/.test(error.code)) {
          cultureHosts.add(u.hostname);
        } else if (culture && !retried && /^(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN)$/.test(error.code)) {
          retried = true;
        } else throw error;
        count--;
        continue;
      }
      if ([301, 302, 303, 307, 308].indexOf(upstream.statusCode) < 0)
        return { upstream: upstream, url: u, deadline: deadline };
      upstream.destroy();
      u = parse(upstream.headers.location, u.href);
    }
    throw new Error('Слишком много перенаправлений источника');
  }

  async function read(address, kind, limit, deadline) {
    var result = await open(address, kind, 'GET', '', {}, deadline);
    var upstream = result.upstream;
    if (upstream.statusCode !== 200) {
      upstream.destroy();
      throw new Error('Источник видео ответил HTTP ' + upstream.statusCode);
    }
    return {
      body: await collect(upstream, limit, result.deadline - now()),
      address: result.url.href,
    };
  }

  async function json(address) {
    var body = (await read(address, 'json', 6 * 1024 * 1024)).body;
    try { return JSON.parse(body); }
    catch (_) { throw new Error('Источник вернул некорректные данные'); }
  }

  async function culturePage(path, deadline) {
    return (await read('https://www.culture.ru' + path, 'culture-page', 6 * 1024 * 1024, deadline)).body;
  }

  async function cultureMaster(address, deadline) {
    return read(address, 'culture', 64 * 1024, deadline);
  }

  function grant(source, address) {
    var time = now();
    grants.forEach(function (item, key) { if (item.expires <= time) grants.delete(key); });
    if (grants.size >= 12) grants.delete(grants.keys().next().value);
    var token = crypto.randomBytes(24).toString('hex') + (source === 'archive' ? '.mp4' : '.m3u8');
    grants.set(token, { token: token, source: source, address: address, children: new Map(),
      bytes: 0, expires: time + 4 * 3600000 });
    return { url: BASE + token };
  }

  async function stream(req, res, path) {
    var control = {};
    function fail(status, headers) {
      if (control.closed || res.finished) return;
      if (res.headersSent) return res.destroy();
      res.writeHead(status, Object.assign({}, RESPONSE_HEADERS, headers));
      res.end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
    var parts = path.split('/'), session = grants.get(parts[0]);
    if (!session || session.expires <= now()) {
      grants.delete(parts[0]);
      return fail(410);
    }
    var address = parts.length === 1 ? session.address : parts.length === 2 && session.children.get(parts[1]);
    if (!address) return fail(403);
    var range = req.headers.range;
    if (range && !/^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/.test(range)) return fail(416);
    res.once('close', function () {
      control.closed = true;
      if (!res.finished && control.cancel) control.cancel();
    });
    try {
      // A rewritten playlist has a different length. Fetch the whole manifest
      // for both GET and HEAD, and pass ranges through only for media bytes.
      var playlist = /\.m3u8$/i.test(parse(address).pathname);
      var result = await open(address, session.source, playlist ? 'GET' : req.method,
        playlist ? '' : range, control);
      var up = result.upstream, status = up.statusCode;
      if (control.closed) return up.destroy();
      var type = String(up.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      var contentRange = up.headers['content-range'];
      if (status !== 200 && status !== 206) {
        up.destroy();
        if (status === 416 && /^bytes \*\/\d+$/.test(contentRange))
          return fail(416, { 'Content-Range': contentRange });
        return fail([403, 404, 410, 416, 451].indexOf(status) >= 0 ? status : 502);
      }
      var headers = Object.assign({}, RESPONSE_HEADERS);
      if (session.source !== 'archive' && (playlist || /mpegurl/.test(type))) {
        if (status !== 200) throw invalid();
        var body = Buffer.from(rewrite(await collect(up, MAX_PLAYLIST, result.deadline - now()), result.url.href, session));
        if (control.closed) return;
        headers['Content-Type'] = PLAYLIST;
        headers['Content-Length'] = body.length;
        res.writeHead(200, headers);
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      if (type && !/^(?:(?:audio|video)\/[a-z0-9.+-]+|application\/(?:octet-stream|mp4)|text\/vtt)$/.test(type))
        throw invalid();
      headers['Content-Type'] = session.source === 'archive' ? 'video/mp4' : type || 'application/octet-stream';
      if (/^\d+$/.test(up.headers['content-length'])) headers['Content-Length'] = up.headers['content-length'];
      if (status === 206) {
        if (!/^bytes \d+-\d+\/(?:\d+|\*)$/.test(contentRange)) throw invalid();
        headers['Content-Range'] = contentRange;
      }
      if (up.headers['accept-ranges'] === 'bytes' || status === 206) headers['Accept-Ranges'] = 'bytes';
      res.writeHead(status, headers);
      up.on('error', function () { fail(502); });
      up.on('aborted', function () { fail(502); });
      if (req.method === 'HEAD') { up.resume(); res.end(); }
      else up.pipe(res);
    } catch (_) {
      if (control.cancel) control.cancel();
      fail(502);
    }
  }

  return { json: json, culturePage: culturePage, cultureMaster: cultureMaster, grant: grant, stream: stream };
}

function cultureVariant(value, base) {
  var u = parse(value, base);
  if (!permitted('culture', u) || u.hostname !== 'video-playlist.culture.ru') throw invalid();
  return u.href;
}

module.exports = { create: create, isPlaylist: isPlaylist, cultureVariant: cultureVariant };
