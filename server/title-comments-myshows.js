'use strict';

const comments = require('./title-comments-text');

async function rpc(get, method, params) {
  const data = await get('https://api.myshows.me/v2/rpc/', { method: 'shows.' + method, params: params });
  if (!data || data.jsonrpc !== '2.0' || data.id !== 1) throw new Error('Некорректный ответ MyShows');
  if (data.error && data.error.code === 404 && method === 'GetByExternalId') return null;
  if (data.error || !data.result) throw new Error('Нет ответа MyShows');
  return data.result;
}

function positive(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function series(c, get) {
  const imdb = Number(c.imdb.slice(2));
  if (!positive(imdb)) return null;
  const match = await rpc(get, 'GetByExternalId', { source: 'imdb', id: imdb });
  if (!match || match.imdbId !== imdb || !positive(match.id)) return null;
  const show = await rpc(get, 'GetById', { showId: match.id, withEpisodes: true });
  if (show.id !== match.id || show.imdbId !== imdb || (c.year && show.year && String(show.year) !== c.year)) return null;
  if (!Array.isArray(show.episodes)) throw new Error('MyShows не вернул список серий');

  // Some catalogues list specials and re-edits under the same number.
  // Only retain an unambiguous (season, episode) belonging to this show.
  const episodes = new Map(), positions = new Map();
  show.episodes.forEach(function (row) {
    if (!row || row.showId !== show.id || row.isSpecial || !positive(row.id) ||
        !positive(row.seasonNumber) || row.seasonNumber > 999 ||
        !positive(row.episodeNumber) || row.episodeNumber > 9999) return;
    const key = row.seasonNumber + ':' + row.episodeNumber;
    if (positions.has(row.id) && positions.get(row.id) !== key) positions.set(row.id, null);
    else positions.set(row.id, key);
    if (episodes.has(key) && episodes.get(key).id !== row.id) {
      episodes.set(key, { id: 0 });
      return;
    }
    episodes.set(key, { id: row.id, season: row.seasonNumber, number: row.episodeNumber });
  });
  const rows = Array.from(episodes.values()).filter(function (row) { return positions.get(row.id); });
  rows.sort(function (a, b) { return a.season - b.season || a.number - b.number; });
  if (!rows.length) return null;
  // Every cached discussion for this show shares one public episode list.
  const choices = rows.map(function (row) { return {season: row.season, number: row.number}; });
  return { id: show.id, episodes: rows, choices: choices };
}

async function discussion(show, selection, get) {
  const episode = selection ? show.episodes.find(function (row) {
    return row.season === selection.season && row.number === selection.number;
  }) : show.episodes[0];
  const result = { items: [], unavailable: false, episodes: show.choices };
  if (!episode) return result;
  result.current = {season: episode.season, number: episode.number};
  result.origin = 'myshows.me/view/episode/' + episode.id + '/';
  try {
    const data = await rpc(get, 'EpisodeComments', { episodeId: episode.id });
    if (!Array.isArray(data.comments)) throw new Error('MyShows не вернул комментарии');
    const rows = data.comments.filter(function (row) {
      return row && row.showId === show.id && row.episodeId === episode.id && row.language === 'ru' &&
        row.statusId === 1 && !row.parentId && !row.isBad && !row.isDeleted && !row.isBlocked &&
        !row.isAutoHidden && row.user && !row.user.isDeleted;
    });
    // "rating" here scores the comment's usefulness, not the show.
    rows.sort(function (a, b) { return b.rating - a.rating || b.id - a.id; });
    result.items = comments.collect(rows, function (row) {
      return comments.item(row.id, row.user.login, row.createdAt, row.comment,
        data.hasSpoilers || row.isSpoiler || row.spoiler, row.rating);
    });
  } catch (_) {
    // Preserve the episode picker on an individual discussion failure.
    result.unavailable = true;
  }
  return result;
}

module.exports = { series: series, discussion: discussion };
