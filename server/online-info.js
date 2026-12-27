'use strict';

// Only display fields from the selected provider. No upstream URLs, access
// credentials, playback grants or raw provider objects reach the UI.
function text(value, limit) {
  if (Array.isArray(value)) value = value[0];
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).slice(0, 5000).replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|quot|apos|nbsp|lt|gt);|&#39;/gi, function (tag) {
      return { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'" }[tag.toLowerCase()] || ' ';
    })
    .replace(/(?:https?:)?\/\/\S+/gi, '').replace(/[<>\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, limit || 300);
}

function names(list, field) {
  if (!Array.isArray(list)) return '';
  return list.slice(0, 12).map(function (entry) {
    return text(field ? entry && entry[field] : entry, 60);
  }).filter(Boolean).slice(0, 6).join(', ');
}

function summary(description) {
  var value = { description: text(description, 640), facts: [], ratings: [] };
  return {
    fact: function (label, content) {
      var display = text(content, 220);
      if (display) value.facts.push({ label: label, value: display });
    },
    rating: function (name, rating, scale, votes) {
      if (typeof rating !== 'number' || !(rating > 0 && rating <= scale) || votes === 0) return;
      var item = { name: name, value: Math.round(rating * 100) / 100, scale: scale };
      if (Number.isSafeInteger(votes) && votes > 0) item.votes = votes;
      value.ratings.push(item);
    },
    result: function () {
      if (value.description || value.ratings.length || value.facts.length) return value;
    },
  };
}

function culture(movie, description) {
  var card = summary(description);
  var people = Array.isArray(movie.participants) ? movie.participants.slice(0, 120) : [];
  function cast(role) {
    return people.filter(function (member) {
      return member && member.type && member.type.name === role && member.person;
    }).map(function (member) { return member.person; });
  }
  var directors = cast('director');
  card.fact('Страны', names(movie.countries, 'title'));
  card.fact('Жанры', names(movie.genres, 'title'));
  card.fact('Режиссёр', names(directors, 'title'));
  card.fact('В ролях', names(cast('actor'), 'title'));
  if (Number.isInteger(movie.ageRestriction) && movie.ageRestriction >= 0 && movie.ageRestriction <= 21)
    card.fact('Возраст', movie.ageRestriction + '+');
  var info = card.result();
  if (info && directors.length === 1) info.director = text(directors[0].title, 100);
  return info;
}

function anime(data) {
  var card = summary(data.description);
  if (data.rating) card.rating('AniLibria', data.rating.average, 10, data.rating.votes);
  if (data.mal) card.rating('MyAnimeList', data.mal.rating, 10, data.mal.votes);
  if (data.shikimori) card.rating('Shikimori', data.shikimori.rating, 10, data.shikimori.votes);
  card.fact('Другое название', data.name && data.name.english);
  card.fact('Жанры', names(data.genres, 'name'));
  card.fact('Возраст', data.age_rating && data.age_rating.label);
  if (data.is_ongoing && data.publish_day) card.fact('День выхода', data.publish_day.description);
  if (Number.isSafeInteger(data.episodes_total) && data.episodes_total > 0)
    card.fact('Серий', data.episodes_total);
  return card.result();
}

function archive(meta) {
  var card = summary(meta.description);
  card.fact('Автор', Array.isArray(meta.creator) ? names(meta.creator) : meta.creator);
  card.fact('Издатель', meta.publisher);
  card.fact('Язык', meta.language);
  return card.result();
}

function library(item) {
  var card = summary(item.Overview);
  card.rating('Зрители', item.CommunityRating, 10);
  card.rating('Критики', item.CriticRating, 100);
  card.fact('В оригинале', item.OriginalTitle);
  card.fact('Жанры', names(item.Genres));
  card.fact('Страны', names(item.ProductionLocations));
  card.fact('Возрастной рейтинг', item.OfficialRating);
  return card.result();
}

module.exports = { text: text, culture: culture, anime: anime, archive: archive, library: library };
