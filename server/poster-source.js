'use strict';

// Construct every public candidate from a fixed origin and a constrained asset ID.
// The two old endpoints, provider cards and saved watchlist entries share the same keys.
var URL = require('url').URL;
var tmdb = 'https://image.tmdb.org', mirror = 'https://imagetmdb.com';
var vilka = 'https://fxmlparsers.in.net/VilkaDB/?wimg=';
var imdb = 'https://images.metahub.space/poster/';
var tmdbPath = /^\/t\/p\/w200\/[a-zA-Z0-9_-]{1,128}\.(jpg|png|webp)$/;

function imdbSource(id) {
  if (typeof id !== 'string' || !/^tt\d{1,12}$/.test(id)) return null;
  return {key:'imdb:' + id, provider:'cinemeta', urls:[
    imdb + 'small/' + id + '/img',
    'https://live.metahub.space/poster/small/' + id + '/img',
    imdb + 'medium/' + id + '/img'
  ]};
}
function publicSource(address) {
  if (typeof address !== 'string' || address.length > 768 || /[\x00-\x20\\#?]/.test(address)) return null;
  var parts = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/.+)$/.exec(address);
  if (!parts) return null;
  var host = parts[1], path = parts[2], match;
  if ((host === 'image.tmdb.org' || host === 'imagetmdb.com') && tmdbPath.test(path)) {
    var urls = [tmdb + path, mirror + path];
    if (host === 'imagetmdb.com') urls.reverse();
    var original = encodeURIComponent(tmdb + path);
    urls.push(vilka + original, 'https://wsrv.nl/?url=' + original + '&output=jpg');
    return {key:'tmdb:' + path, provider:'cub', urls:urls};
  }
  if (host === 'images.metahub.space' || host === 'live.metahub.space') {
    match = /^\/poster\/(small|medium)\/(tt\d{1,12})\/img$/.exec(path);
    if (!match) return null;
    var source = imdbSource(match[2]);
    var requested = 'https://' + host + path;
    source.urls = [requested].concat(source.urls.filter(function (url) { return url !== requested; })).slice(0, 3);
    return source;
  }
  if (/^(img\.)?yts\.(gg|pw)$/.test(host)) {
    match = /^(\/assets\/images\/movies\/[a-zA-Z0-9_-]{1,300}\/)(small|medium|large)-cover\.(jpg|png|webp)$/.exec(path);
    if (!match) return null;
    var cdn = 'https://img.yts.pw';
    var other = match[1] + (match[2] === 'small' ? 'medium' : 'small') + '-cover.' + match[3];
    return {key:'yts:' + match[1], provider:'yts', urls:[
      cdn + path, (host === 'img.yts.pw' ? 'https://yts.pw' : 'https://' + host) + path, cdn + other
    ]};
  }
  return null;
}
function local(address, provider, imdbId) {
  var source = publicSource(address), backup = imdbSource(imdbId);
  if (!source || source.provider !== provider) return '';
  return '/catalog-poster?url=' + encodeURIComponent(address) +
    (backup && provider !== 'cinemeta' ? '&imdb=' + imdbId : '');
}

function filmixAllowed(value, id, initial) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\\#]/.test(value) || !/^[1-9]\d{0,9}$/.test(String(id))) return false;
  var u;
  try { u = new URL(value); } catch (_) { return false; }
  if (u.port || u.username || u.password || u.hash || u.href.length > 2048 ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) || initial && u.origin !== initial.origin) return false;
  // The legacy mobile API only has HTTP for these public, token-free thumbnails.
  // Pin the exact host, directory and content ID, including its _0.jpg -> .jpg redirect.
  if (u.hostname === 'thumbs.filmixapp.cyou') {
    var filename = new RegExp('^/posters/[0-9]{1,6}/thumbs/w[0-9]{2,4}/[a-zA-Z0-9_-]{1,254}_' + id + '(?:_[0-9]+)?[.]jpg$');
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.search && filename.test(u.pathname);
  }
  return u.protocol === 'https:' && /\.(?:jpe?g|png|webp)$/i.test(u.pathname);
}

module.exports = {
  publicSource:publicSource, imdbSource:imdbSource, local:local, filmixAllowed:filmixAllowed,
  tmdb:tmdb, tmdbPath:tmdbPath
};
