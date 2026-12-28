'use strict';

// Fixed public origins only. Never follow redirects or send user credentials.
const https = require('https');
const zlib = require('zlib');
const URL = require('url').URL;
const publicLookup = require('./filmix').publicLookup;
const origins = ['tmdb.cub.best', 'v3-cinemeta.strem.io', 'query.wikidata.org'];

function read(address, timeout, rpc) {
  return new Promise(function (resolve, reject) {
    const url = new URL(address);
    const html = /^https:\/\/ru\.kinorium\.com\/[1-9]\d{0,9}\/$/.test(address);
    const cub = /^https:\/\/cub\.(best|black)\/api\/discuss\/get\/(movie|tv)_[1-9]\d{0,11}\/1\/ru$/.test(address);
    const myshows = address === 'https://api.myshows.me/v2/rpc/';
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        (origins.indexOf(url.hostname) < 0 && !html && !cub && !myshows) || myshows !== !!rpc ||
        (rpc && ['shows.GetByExternalId', 'shows.GetById', 'shows.EpisodeComments'].indexOf(rpc.method) < 0)) {
      return reject(new Error('Некорректный источник'));
    }
    const limit = html || myshows || url.hostname === 'v3-cinemeta.strem.io' ? 1536 * 1024 : 384 * 1024;
    const chunks = [];
    let received = 0, decoded = 0;
    let timer, request, gunzip, done = false;
    function fail() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (gunzip) gunzip.destroy();
      if (request) request.destroy();
      reject(new Error('Источник не ответил'));
    }
    const headers = {
      Accept: html ? 'text/html' : 'application/json, application/sparql-results+json',
      'Accept-Encoding': 'gzip',
      'Accept-Language': 'ru',
      'User-Agent': 'VolKino/1.0 (https://github.com/js2me/Volkino)',
    };
    // Node 8 on webOS needs the two-argument form and TLS curve negotiation.
    const options = {
      hostname: url.hostname, path: url.pathname + url.search, headers: headers,
      agent: false, lookup: publicLookup, ecdhCurve: 'auto', rejectUnauthorized: true,
    };
    function onResponse(response) {
      response.on('error', fail);
      response.on('aborted', fail);
      const expected = Number(response.headers['content-length']);
      const encoding = response.headers['content-encoding'];
      if (done || response.statusCode !== 200 || expected > limit ||
          (encoding && encoding !== 'identity' && encoding !== 'gzip')) return fail();
      // Bound both the wire bytes and the expanded body before parsing either
      // a long series' episode list or a public page with short review quotes.
      response.on('data', function (chunk) {
        received += chunk.length;
        if (received > limit) fail();
      });
      if (encoding === 'gzip') {
        gunzip = zlib.createGunzip();
        gunzip.on('error', fail);
        response.pipe(gunzip);
      }
      const data = gunzip || response;
      data.on('data', function (chunk) {
        if (done) return;
        decoded += chunk.length;
        if (decoded > limit) return fail();
        chunks.push(chunk);
      });
      data.on('end', function () {
        if (done) return;
        if (response.complete === false || (isFinite(expected) && expected !== received)) return fail();
        done = true;
        clearTimeout(timer);
        try {
          const text = Buffer.concat(chunks, decoded).toString();
          resolve(html ? text : JSON.parse(text));
        } catch (_) {
          reject(new Error('Некорректный ответ источника'));
        }
      });
    }
    if (rpc) {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: rpc.method, params: rpc.params });
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(body);
      options.method = 'POST';
      request = https.request(options, onResponse);
      request.on('error', fail);
      request.end(body);
    } else {
      request = https.get(options, onResponse);
      request.on('error', fail);
    }
    // Include DNS and TLS handshakes and slow trickles in the same budget.
    timer = setTimeout(fail, timeout);
  });
}
module.exports = read;
