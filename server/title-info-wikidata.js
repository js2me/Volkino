'use strict';

// Query only by a previously matched ID. Never interpolate a free-form title.
// P444 can be a score, a percentage or even text. Only take known source /
// determination method pairs and keep each scale and observation date intact.
const reviews = [
  { site: 'Q105584', method: 'Q108403393', name: 'Rotten Tomatoes', scale: 100, unit: '%' },
  { site: 'Q150248', method: 'Q106515043', name: 'Metacritic', scale: 100 },
  { site: 'Q18709181', method: 'Q107218751', name: 'Letterboxd', scale: 5 },
];

function value(row, name) {
  return row[name] && typeof row[name].value === 'string' ? row[name].value : '';
}

async function queryRows(query, get) {
  const data = await get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query));
  const bindings = data && data.results && data.results.bindings;
  if (!Array.isArray(bindings)) throw new Error('Некорректный ответ Wikidata');
  return bindings;
}

function rating(rows, rule) {
  let latest = null;
  rows.forEach(function (row) {
    if (value(row, 'source') !== 'http://www.wikidata.org/entity/' + rule.site ||
        value(row, 'method') !== 'http://www.wikidata.org/entity/' + rule.method) return;
    const parts = value(row, 'score').match(/^(\d{1,3}(?:[.,]\d{1,2})?)\s*(%|\/\d+)$/);
    if (!parts || parts[2] !== (rule.unit || '/' + rule.scale)) return;
    const score = Number(parts[1].replace(',', '.'));
    if (score > rule.scale) return;
    const date = value(row, 'date').slice(0, 10);
    const observed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
    if (latest && latest.date >= observed) return;
    latest = { name: rule.name, value: score, scale: rule.scale, date: observed };
    if (rule.unit) latest.unit = rule.unit;
  });
  return latest;
}

module.exports = async function wikidata(context, get) {
  const property = context.type === 'tv' ? 'P4983' : 'P4947';
  const identity = /^tt\d{1,12}$/.test(context.imdb) ? 'P345 "' + context.imdb + '"'
    : /^\d{1,12}$/.test(context.tmdb) ? property + ' "' + context.tmdb + '"' : '';
  if (!identity) return null;
  const query = [
    'SELECT ?work ?imdb ?movie ?tv ?score ?source ?method ?date WHERE {',
    '?work wdt:' + identity + '; p:P444 ?statement .',
    'OPTIONAL { ?work wdt:P345 ?imdb }',
    'OPTIONAL { ?work wdt:P4947 ?movie }',
    'OPTIONAL { ?work wdt:P4983 ?tv }',
    '?statement ps:P444 ?score; pq:P447 ?source; pq:P459 ?method; wikibase:rank ?rank .',
    'FILTER (?rank != wikibase:DeprecatedRank)',
    'OPTIONAL { ?statement pq:P585 ?date }',
    '} LIMIT 48',
  ].join(' ');
  const bindings = await queryRows(query, get);
  const rows = bindings.filter(function (row) {
    if (!row || !value(row, 'work') || value(row, context.type === 'tv' ? 'movie' : 'tv')) return false;
    if (context.imdb && value(row, 'imdb') !== context.imdb) return false;
    return !context.tmdb || (context.imdb && !value(row, context.type)) || value(row, context.type) === context.tmdb;
  });
  if (new Set(rows.map(function (row) { return value(row, 'work'); })).size !== 1) return null;
  const ratings = reviews.map(function (rule) { return rating(rows, rule); }).filter(Boolean);
  if (!ratings.length) return null;
  return {
    source: 'Wikidata', title: context.title, year: context.year, ratings: ratings,
    facts: [], description: '',
  };
};

// Cinemeta often returns an English name even for a Russian-language release.
// Check original titles and directors by a bounded list of candidate IDs.
module.exports.originals = async function originals(ids, type, get) {
  if (!ids.length || ids.length > 6 || ids.some(function (id) { return !/^tt\d{1,12}$/.test(id); })) return [];
  const query = [
    'SELECT DISTINCT ?work ?imdb ?original ?director ?tv ?movie WHERE {',
    'VALUES ?imdb { "' + ids.join('" "') + '" }',
    '?work wdt:P345 ?imdb ; wdt:P1476 ?original .',
    'OPTIONAL { ?work wdt:P4947 ?movie } OPTIONAL { ?work wdt:P4983 ?tv }',
    'OPTIONAL { ?work wdt:P57 / rdfs:label ?director FILTER (LANG(?director)="ru") }',
    '} LIMIT 48',
  ].join(' ');
  const rows = await queryRows(query, get);
  if (rows.length >= 48) return [];
  return rows.filter(function (row) {
    return row && value(row, 'work') && ids.indexOf(value(row, 'imdb')) >= 0 &&
      value(row, type) && !value(row, type === 'tv' ? 'movie' : 'tv');
  }).map(function (row) {
    return { work: value(row, 'work'), imdb: value(row, 'imdb'), tmdb: value(row, type),
      title: value(row, 'original'), director: value(row, 'director') };
  });
};

// The title itself (especially a private library title) never goes into SPARQL.
// Require an exact, unique work of the right type for the review permalink.
module.exports.links = async function links(c, get) {
  const tv = c.type === 'tv';
  const property = tv ? 'P4983' : 'P4947';
  const id = /^[1-9]\d{0,11}$/.test(c.tmdb) ? property + ' "' + c.tmdb + '"'
    : /^tt\d{1,12}$/.test(c.imdb) ? 'P345 "' + c.imdb + '"' : '';
  if (!id) return null;
  const rows = await queryRows([
    'SELECT DISTINCT ?work ?tmdb ?imdb ?kino WHERE {',
    '?work wdt:' + id + '; wdt:' + property + ' ?tmdb .',
    'FILTER NOT EXISTS { ?work wdt:' + (tv ? 'P4947' : 'P4983') + ' ?other }',
    'OPTIONAL { ?work wdt:P345 ?imdb }',
    'OPTIONAL { ?work wdt:P8847 ?kino }',
    '} LIMIT 2',
  ].join(' '), get);
  if (rows.length !== 1 || !rows[0] || !value(rows[0], 'work')) return null;
  const tmdb = value(rows[0], 'tmdb'), imdb = value(rows[0], 'imdb'), kino = value(rows[0], 'kino');
  if (!/^[1-9]\d{0,11}$/.test(tmdb) || (c.tmdb && tmdb !== c.tmdb) || (c.imdb && imdb !== c.imdb)) return null;
  return {
    tmdb: tmdb, imdb: /^tt\d{1,12}$/.test(imdb) ? imdb : '',
    kinorium: /^[1-9]\d{0,9}$/.test(kino) ? kino : '',
  };
};
