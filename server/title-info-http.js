'use strict';

// Fixed public origins only. Never follow links/redirects or send user credentials.
const https = require('https');
const URL = require('url').URL;
const origins = ['tmdb.cub.best', 'v3-cinemeta.strem.io', 'query.wikidata.org'];

module.exports = function fetchJSON(address, timeout) {
  return new Promise(function (resolve, reject) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || origins.indexOf(url.hostname) < 0) {
      return reject(new Error('Некорректный источник'));
    }
    // Cinemeta includes an episode list in the series metadata.
    const limit = url.hostname === 'v3-cinemeta.strem.io' ? 1536 * 1024 : 384 * 1024;
    const chunks = [];
    let received = 0;
    let timer, done = false;
    function fail() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      request.destroy();
      reject(new Error('Источник не ответил'));
    }
    const headers = {
      Accept: 'application/json, application/sparql-results+json',
      'User-Agent': 'VolKino/1.0 (https://github.com/js2me/Volkino)',
    };
    // The two-argument form works on Node 8 on webOS.
    const request = https.get({hostname: url.hostname, path: url.pathname + url.search, headers: headers}, function (response) {
      response.on('error', fail);
      response.on('aborted', fail);
      if (response.statusCode !== 200 || Number(response.headers['content-length']) > limit) return fail();
      response.on('data', function (chunk) {
        if (done) return;
        received += chunk.length;
        if (received > limit) return fail();
        chunks.push(chunk);
      });
      response.on('end', function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString()));
        } catch (_) {
          reject(new Error('Некорректный ответ источника'));
        }
      });
    });
    request.on('error', fail);
    // Include DNS and TLS handshakes in the budget, even for a slow trickle of data.
    timer = setTimeout(fail, timeout);
  });
};
