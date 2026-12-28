'use strict';

// Read-only, per-source requests. A slow discussion cannot block another
// provider, and no title leaves the helper until the user opens comments.
const title = require('./title-info');
const read = require('./title-info-http');
const wikidata = require('./title-info-wikidata');
const comments = require('./title-comments-text');
const kinorium = require('./title-comments-kinorium');
const myshows = require('./title-comments-myshows');

function selection(q) {
  if (q.source !== 'cub' && q.source !== 'kinorium' && !(q.source === 'myshows' && q.type === 'tv')) {
    throw new Error('Неизвестный источник комментариев');
  }
  if (q.season === undefined && q.episode === undefined) return null;
  if (q.source !== 'myshows' || typeof q.season !== 'string' || typeof q.episode !== 'string' ||
      !/^[1-9]\d{0,2}$/.test(q.season) || !/^[1-9]\d{0,3}$/.test(q.episode)) {
    throw new Error('Некорректный сезон или серия');
  }
  return { season: Number(q.season), number: Number(q.episode) };
}

async function cub(card, get) {
  const id = card.type + '_' + card.tmdb;
  async function fetch(host) {
    const data = await get('https://' + host + '/api/discuss/get/' + id + '/1/ru');
    if (!data || data.secuses !== true || data.page !== 1 || !Array.isArray(data.result)) {
      throw new Error('Некорректный ответ CUB');
    }
    return comments.collect(data.result, function (row) {
      if (row.card_id !== id || row.lang !== 'ru' || row.ban_id !== 0 || row.parent_id || row.deleted) return null;
      // The fallback display name in the upstream client is an email field.
      // Never expose that field, even when a public nickname is absent.
      return comments.item(row.id, row.nickname, row.published, row.comment, row.spoiler, row.liked);
    });
  }
  try { return await fetch('cub.best'); }
  catch (_) { return fetch('cub.black'); }
}

function create(options) {
  options = options || {};
  const now = options.now || Date.now;
  const timeout = options.timeout || 5000;
  const cache = new Map(), pending = new Map();
  let active = 0;

  // Cache normalized values only. A provider failure is immediately retryable.
  async function remember(key, ttl, load) {
    const old = cache.get(key);
    if (old && old.expires > now()) return old.value;
    if (pending.has(key)) return pending.get(key);
    const request = Promise.resolve().then(load);
    pending.set(key, request);
    try {
      const value = await request;
      if (!value || !value.unavailable) {
        cache.delete(key);
        if (cache.size >= 32) cache.delete(cache.keys().next().value);
        cache.set(key, { value: value, expires: now() + (value ? ttl : 120000) });
      }
      return value;
    } finally {
      pending.delete(key);
    }
  }

  async function load(c, source, episode) {
    if (active >= 4) throw new Error('Слишком много запросов. Попробуйте позже.');
    active++;
    try {
      const deadline = Date.now() + Math.min(14000, timeout * 4);
      async function get(address, rpc) {
        // Public HTML is larger than the JSON feeds and can arrive later.
        const budget = !options.timeout && address.indexOf('https://ru.kinorium.com/') === 0 ? 9000 : timeout;
        const ms = Math.min(budget, deadline - Date.now());
        if (ms <= 0) throw new Error('Время ожидания истекло');
        if (!options.read) return read(address, ms, rpc);
        let timer;
        try {
          return await Promise.race([options.read(address, ms, rpc), new Promise(function (_, reject) {
            timer = setTimeout(function () { reject(new Error('Время ожидания истекло')); }, ms);
          })]);
        } finally { clearTimeout(timer); }
      }
      function identify(card) {
        return remember('identity:' + JSON.stringify(card), 3600000, function () {
          return title.identify(card, get, options.filmix, timeout);
        });
      }
      const empty = { items: [], unavailable: false };
      const card = c.tmdb || c.imdb ? c : await identify(c);
      if (!card) return empty;
      const linkKey = 'links:' + [card.type, card.tmdb, card.imdb].join(':');
      function links() {
        return remember(linkKey, 3600000, function () { return wikidata.links(card, get); });
      }
      if (source === 'kinorium') {
        const ref = await links();
        if (!ref || !ref.kinorium) return empty;
        const origin = 'ru.kinorium.com/' + ref.kinorium + '/';
        const html = await get('https://' + origin);
        return { items: kinorium(html, ref.kinorium, card), unavailable: false, origin: origin };
      }
      async function reference(needed) {
        if (card[needed]) return card;
        // Share Kinorium's pending or cached cross-reference. When opening
        // episodes after that request failed, try direct TMDB metadata first.
        const saved = cache.get(linkKey);
        const known = pending.has(linkKey) || (saved && saved.expires > now());
        const order = needed === 'imdb' && !known ? [identify, links] : [links, identify];
        let offline;
        for (const lookup of order) {
          try {
            const ref = await lookup(card);
            if (ref && ref[needed]) return Object.assign({}, card, ref);
          } catch (error) { offline = error; }
        }
        if (offline) throw offline;
        return null;
      }
      if (source === 'cub') {
        const work = await reference('tmdb');
        return work ? { items: await cub(work, get), unavailable: false } : empty;
      }
      // Cache by the original verified identity, before translating it to
      // IMDb. Switching episodes must not repeat a failed Wikidata lookup.
      const key = 'show:' + [card.tmdb, card.imdb, card.year].join(':');
      const show = await remember(key, 900000, async function () {
        const work = await reference('imdb');
        return work ? myshows.series(work, get) : null;
      });
      return show ? await myshows.discussion(show, episode, get) : empty;
    } finally {
      active--;
    }
  }

  async function lookup(q) {
    const c = title.context(q), episode = selection(q);
    const key = JSON.stringify([q.source, c, episode]);
    try {
      return await remember(key, 300000, function () { return load(c, q.source, episode); });
    } catch (_) {
      return { items: [], unavailable: true };
    }
  }

  return { lookup: lookup };
}

module.exports = { create: create };
