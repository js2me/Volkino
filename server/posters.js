'use strict';
// One bounded loader for the home page, saved cards, previews and details.
var URL = require('url').URL;
var sources = require('./poster-source'), transport = require('./catalog-http');
var checkImage = require('./poster-image'), posterCache = require('./poster-cache');
var fresh = 24 * 3600000, attempt = 4000, budget = 15000;

function remember(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}
function unavailable() { return new Error('Постер недоступен'); }

function create(options) {
  options = options || {};
  var cache = options.cache || posterCache.create(options), now = options.now || Date.now;
  var pending = new Map(), reads = new Map(), failed = new Map(), repairs = new Map(), hosts = new Map();
  var queue = [], active = 0, generation = 0;

  function clearPrivate() {
    generation++;
    cache.clearPrivate();
  }
  function current(source) { return !source.filmixId || source.generation === generation; }

  // Bound both open connections and the number of unique queued images. A
  // background refresh must not jump in front of a missing visible poster.
  function schedule(work, background, deadline) {
    if (queue.length >= 80) return Promise.reject(unavailable());
    return new Promise(function (resolve, reject) {
      function done() {
        active--;
        if (queue.length) queue.shift().start();
      }
      function start() {
        clearTimeout(timer);
        active++;
        work().then(resolve, reject).then(done);
      }
      if (active < 5) return start();
      var index = background ? -1 : queue.findIndex(function (job) { return job.background; });
      var job = {start:start, background:background};
      var timer = setTimeout(function () {
        var position = queue.indexOf(job);
        if (position < 0) return;
        queue.splice(position, 1);
        reject(unavailable());
      }, Math.max(1, deadline - now()));
      queue.splice(index < 0 ? queue.length : index, 0, job);
    });
  }

  function pause(host, error) {
    // A single missing or corrupt file says nothing about other titles.
    var limited = error.status === 429 || (error.status === 503 && !!error.retryAfter);
    if (!limited && !error.code && !(error.status >= 500)) return;
    var seconds = Number(error.retryAfter) || (Date.parse(error.retryAfter) - now()) / 1000;
    var delay = limited ? Math.min(900, Math.max(3, seconds || 60)) * 1000 : error.code ? 300000 : 30000;
    remember(hosts, host, {until:now() + delay, retry:now() + (limited ? delay : 3000), limited:limited}, 64);
  }

  function rateLimited(host) {
    var state = hosts.get(host);
    return !!(state && state.limited && state.until > now());
  }

  async function external(source, deadline, previous) {
    var ready = [], delayed = [], tried = new Set();
    source.urls.forEach(function (address) {
      var host = new URL(address).hostname, state = hosts.get(host);
      if (rateLimited(host)) return;
      var list = state && state.until > now() ? delayed : ready;
      list.push({host:host, address:address});
    });
    var candidates = ready.concat(delayed);
    for (var index = 0; index < candidates.length; index++) {
      var candidate = candidates[index];
      var host = candidate.host, state = hosts.get(host);
      if (now() >= deadline) break;
      if (state && state.retry > now() && (state.limited || !ready.length || tried.has(host))) continue;
      tried.add(host);
      try {
        var remaining = Math.ceil((deadline - now()) / (candidates.length - index));
        var image = await transport.image(candidate.address, source, now() + Math.min(attempt, remaining), rateLimited);
        if (!rateLimited(host)) hosts.delete(host);
        // A browser decoder may reject even a structurally valid container.
        // On its explicit retry, look for different bytes before replacing it.
        if (!previous || !previous.data.equals(image.data)) return image;
      } catch (error) {
        pause(error.upstreamHost || host, error);
      }
    }
    throw unavailable();
  }

  async function filmix(source, deadline, previous) {
    var last;
    for (var pass = 0; pass < 2; pass++) {
      if (!current(source) || deadline <= now()) break;
      var timer, until = Math.min(now() + 6000, deadline);
      try {
        // A shared details lookup can predate the poster request. Bound the wait
        // as well as passing a hard deadline to any new metadata request.
        var hint = await Promise.race([
          options.filmix.posterSource(source.filmixId, pass > 0, until),
          new Promise(function (_, reject) {
            timer = setTimeout(function () { reject(unavailable()); }, Math.max(1, until - now()));
          })
        ]);
      } finally { clearTimeout(timer); }
      if (!current(source) || !hint || hint.url === last) break;
      last = hint.url;
      if (!sources.filmixAllowed(last, source.filmixId)) continue;
      // Unauthenticated mobile HTTP metadata must not pick an arbitrary HTTPS
      // origin. A verified API can nominate a CDN, pinned through all redirects.
      var origin = new URL(last);
      if (hint.web || hint.secure) {
        if (origin.protocol !== 'https:') continue;
      } else if (origin.hostname !== 'thumbs.filmixapp.cyou') continue;
      try {
        source.urls = [last];
        source.web = hint.web;
        return await external(source, deadline, previous);
      } catch (_) {
        // An expired thumbnail can be replaced by refreshing its metadata once.
        var state = hosts.get(origin.hostname);
        if (state && state.until > now()) break;
      }
    }
    throw unavailable();
  }

  function read(source) {
    if (reads.has(source.key)) return reads.get(source.key);
    if (reads.size >= 96) return Promise.reject(unavailable());
    var result = cache.get(source.key).then(function (image) {
      if (image) return checkImage(image);
    }).catch(function () { return null; }).then(function (image) {
      reads.delete(source.key);
      return image;
    });
    reads.set(source.key, result);
    return result;
  }

  function load(source, deadline, previous, background) {
    var key = source.key;
    if (pending.has(key)) return pending.get(key);
    if (failed.get(key) > now()) return Promise.reject(unavailable());
    var task = schedule(async function () {
      if (deadline <= now() || !current(source)) throw unavailable();
      var image = source.filmixId ? await filmix(source, deadline, previous) : await external(source, deadline, previous);
      if (!current(source)) throw unavailable();
      await cache.put(key, image, !!source.filmixId);
      return image;
    }, background, deadline).then(function (image) {
      pending.delete(key);
      failed.delete(key);
      return image;
    }, function (error) {
      pending.delete(key);
      remember(failed, key, now() + (background ? 60000 : 3000), 256);
      throw error;
    });
    pending.set(key, task);
    return task;
  }

  async function resolve(source, backup, retry) {
    var deadline = now() + budget, saved = await read(source);
    if (!current(source)) throw unavailable();
    // Look for either verified copy before doing any network I/O. A fallback
    // is keyed by its own ID, never written into the primary asset's slot.
    var alternative = !saved && backup && await read(backup);
    var hit = saved || alternative, owner = saved ? source : backup;
    if (hit) {
      var repairing = pending.has(source.key) || backup && pending.has(backup.key);
      if (!retry || (repairs.get(source.key) > now() && !repairing)) {
        if (now() - hit.at >= fresh) load(owner, deadline, null, true).catch(function () {});
        return hit;
      }
      remember(repairs, source.key, now() + 60000, 256);
    }
    // On a decoder error try the original host again even when the bad copy
    // came from the secondary catalog. Reserve time for both providers.
    try {
      return await load(source, backup ? deadline - 3000 : deadline, hit, false);
    } catch (primaryError) {
      if (backup) {
        if (saved) alternative = await read(backup);
        if (alternative && (!hit || !hit.data.equals(alternative.data))) return alternative;
        try { return await load(backup, deadline, hit, false); }
        catch (_) { /* keep the previous copy if the network is down */ }
      }
      if (hit) return hit;
      throw primaryError;
    }
  }

  async function serve(req, res, route, q) {
    var source, backup = sources.imdbSource(q.imdb), retry = q.retry === '1';
    if (route === '/catalog-poster') source = sources.publicSource(q.url);
    if (route === '/poster' && typeof q.path === 'string' && sources.tmdbPath.test(q.path))
      source = sources.publicSource(sources.tmdb + q.path);
    if (route === '/filmix-poster' && typeof q.id === 'string' && /^[1-9]\d{0,9}$/.test(q.id) && Number(q.id) <= 2147483647)
      source = {key:'filmix:' + generation + ':' + q.id, generation:generation, filmixId:Number(q.id)};
    var headers = {'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin'};
    try {
      if (!source || q.imdb !== undefined && (!backup || source.filmixId || source.provider === 'cinemeta')) {
        res.writeHead(400, headers);
        return res.end();
      }
      var image = await resolve(source, backup, retry);
      if (!current(source)) throw unavailable();
      if (!source.filmixId && !retry && (!image.at || now() - image.at < fresh)) headers['Cache-Control'] = 'public, max-age=10800';
      headers['Content-Type'] = image.type;
      headers['Content-Length'] = image.data.length;
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : image.data);
    } catch (_) {
      if (!res.headersSent) {
        res.writeHead(502, headers);
        res.end();
      }
    }
  }
  return {serve:serve, clearPrivate:clearPrivate};
}

module.exports = {create:create};
