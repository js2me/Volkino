'use strict';

const comments = require('./title-comments-text');

// Read only public schema.org Review blocks from the exact work's main page.
// Never execute scripts, load subresources, or follow links from the page.
function attribute(tag, name) {
  const match = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))', 'i').exec(tag);
  return match ? match[1] || match[2] || match[3] || '' : '';
}

function parseReview(block, id) {
  const tag = block.slice(0, block.indexOf('>') + 1);
  if (attribute(tag, 'data-movieid') !== id || attribute(tag, 'data-isepisode') !== 'false' ||
      /data-isseasoncheck\s*=\s*["']?true|status-list__comment-episodes/i.test(block)) return null;
  const author = /<a\b[^<>]{0,600}\bitemprop=["']name["'][^<>]{0,600}>/i.exec(block);
  const body = /\bitemprop=["']reviewBody["']/i.exec(block);
  if (!author || !body || body.index < author.index) return null;
  const content = /<div\b[^<>]{0,500}\bclass=["']status_text\s*["'][^<>]{0,500}>([\s\S]*?)<\/div>/i.exec(block.slice(body.index));
  if (!content) return null;
  const paragraph = /<p\s+class=["']par["']>([\s\S]*?)<\/p>/gi;
  const parts = [];
  let match;
  while ((match = paragraph.exec(content[1])) && parts.length < 6) parts.push(match[1]);
  const row = comments.item(Number(attribute(tag, 'data-log')), attribute(author[0], 'content'),
    Number(attribute(tag, 'data-timestamp')) * 1000, parts.join('\n'), true);
  // There is no reliable spoiler flag here. Hide the quote until requested.
  if (!row || row.author === 'Зритель') return null;
  const rating = Number(attribute(tag, 'data-rating'));
  if (Number.isInteger(rating) && rating >= 1 && rating <= 10) row.rating = rating;
  return row;
}

module.exports = function kinorium(html, id, c) {
  const canonical = typeof html === 'string' && /<link\b[^<>]{0,512}\brel=["']canonical["'][^<>]{0,512}>/i.exec(html);
  if (!canonical) throw new Error('Не удалось прочитать страницу Кинориума');
  if (attribute(canonical[0], 'href') !== 'https://ru.kinorium.com/' + id + '/') return [];
  const type = /nav_type(?:\[\]|%5B%5D)=(movie|serial)\b/i.exec(html);
  const release = /<meta\s+itemprop=["']datePublished["']\s+content=["'](\d{4})/i.exec(html);
  if (!type || type[1] !== (c.type === 'tv' ? 'serial' : 'movie') ||
      (c.year && release && release[1] !== c.year)) return [];
  const tag = /<div\b[^<>]{0,1200}\bitemprop=["']reviews["'][^<>]{0,240}>/gi;
  const starts = [];
  let match;
  while ((match = tag.exec(html)) && starts.length < 26) starts.push(match.index);
  const entries = comments.collect(starts.slice(0, 25), function (start, i) {
    const next = starts[i + 1] || html.length;
    return parseReview(html.slice(start, Math.min(start + 14000, next)), id);
  });
  // §2.2 of the site's terms: limit all quotes and author names together
  // to 300 characters. Prefer whole short opinions and retain attribution.
  const complete = entries.filter(function (entry) { return entry.author.length + entry.text.length <= 140; });
  return (complete.length ? complete : entries).slice(0, 2).map(function (entry, _, selected) {
    const limit = Math.floor(280 / selected.length) - entry.author.length;
    entry.text = comments.shorten(entry.text, limit);
    return entry;
  });
};
