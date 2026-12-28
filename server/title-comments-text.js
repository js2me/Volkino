'use strict';

// All upstream text is untrusted. Keep paragraphs but never pass through
// markup, profiles, avatars, e-mail fields, links or directional overrides.
function decode(value) {
  if (typeof value !== 'string') return '';
  return value.slice(0, 6000)
    .replace(/&amp;/gi, '&').replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(x[\da-f]{1,6}|\d{1,7});/gi, function (_, entity) {
      const n = /^x/i.test(entity) ? parseInt(entity.slice(1), 16) : Number(entity);
      return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '';
    });
}

function plain(value) {
  return value
    .replace(/<(script|style)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<(?:br\b[^<>]*|\/p)\s*\/?>/gi, '\n').replace(/<[^<>]*>/g, '')
    .replace(/\[\/?(?:b|i|quote|spoiler|url|img)(?:=[^\]]{0,256})?\]/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\w.+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,24}\b/gi, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function shorten(text, limit) {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\ud800-\udbff]$/, '').trim() + '…';
}

// V8 can retain a whole upstream page through a short slice of an author
// name or quote. Give the bounded cache its own small, well-formed strings.
function copy(text) {
  return Buffer.from(text, 'utf8').toString('utf8');
}

function date(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const d = new Date(value);
  if (!(d.getUTCFullYear() >= 1990 && d.getUTCFullYear() <= 2100)) return '';
  return d.toISOString().slice(0, 10);
}

function item(id, author, published, raw, spoiler, likes) {
  if (!Number.isSafeInteger(id) || id < 1 || typeof raw !== 'string') return null;
  // A spoiler marker can itself be escaped or be one of several CSS
  // classes. Inspect it before discarding the presentation markup.
  const decoded = decode(raw);
  const hidden = !!spoiler || /\bspoilers?\b|\|\||>!|спойлер[ыа]?\s*[:!]/i.test(decoded);
  const text = plain(decoded);
  if (!text) return null;
  const name = plain(decode(author)).replace(/\s+/g, ' ');
  const entry = {
    id: String(id),
    author: name && !name.includes('@') ? copy(shorten(name, 52)) : 'Зритель',
    date: date(published),
    text: copy(shorten(text, 3000)),
    spoiler: hidden,
  };
  if (Number.isSafeInteger(likes) && likes > 0 && likes < 1000000000) entry.likes = likes;
  return entry;
}

// Ignore duplicate comments and cap retained text, including unusually long
// discussions. This helper also runs on TVs with a 64 MB Node heap.
function collect(rows, parse) {
  const ids = new Set(), texts = new Map(), items = [];
  let length = 0;
  for (let i = 0; i < rows.length; i++) {
    const entry = rows[i] != null && parse(rows[i], i);
    if (!entry) continue;
    const duplicate = texts.get(entry.text);
    if (duplicate && entry.spoiler) duplicate.spoiler = true;
    if (duplicate || ids.has(entry.id)) continue;
    ids.add(entry.id);
    texts.set(entry.text, entry);
    items.push(entry);
    length += entry.text.length;
    if (items.length >= 60 || length >= 48000) break;
  }
  return items;
}

module.exports = { item: item, collect: collect, shorten: shorten };
