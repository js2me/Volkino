import type { MediaFile, SavedHistory } from './types';

type Episode = {
  season?: number;
  first: number;
  last?: number;
  // Some release names need a second, differently numbered file to be credible.
  pattern?: string;
};

const extra =
  /(?:^|[ -])(?:samples?|trailers?|teasers?|bonus(?:es)?|extras?|featurettes?|behind the scenes|deleted scenes|making of|opening|ending|(?:nc)?(?:op|ed)|трейлеры?|тизеры?|бонусы?|с[эе]мпл|допы|доп материалы|дополнительные материалы|заставка)\d*(?=$|[ -])/;
const specials =
  /(?:^|[ -])(?:specials?|спецвыпуски?|спецсери[ия]|ova|oad|sp)(?=$|[ -]|\d)/;
const seasonMarker =
  /(?:^|[ -])(?:(\d{1,2})[ -]?(?:сезон|season)|(?:сезон|season|[sс])[ -]?(\d{1,2}))(?=$|[ -]|[eе])/g;
const seasonRange =
  /(?:^|[ -])(?:сезоны|seasons|(?:сезон|season|s)[ -]?\d{1,2}-(?:s)?\d{1,2}|\d{1,2}-\d{1,2} (?:сезон|season))(?=$|[ -]|[eе])/;
const episodeMarker =
  /(?:^|[ -])(?:episode|ep|[eе]|серия|серии|сер|эпизод)[ -]?(?=\d)/;
const crossMarker = /(?:^|[ -])(\d{1,2}) ?[xх×] ?(?=\d{1,2}(?:$|[ -]))/;
const technical =
  /(?:^|[ -])(?:[xh] ?26[45]|hevc|avc|(?:8|10|12) ?bits?|(?:360|480|576|720|1080|1440|2160|4320)[pi]?|[248]k|bd ?rip|web[ -]?(?:dl|rip)|blu[ -]?ray|hdr|dvd ?rip|(?:aac|e?ac3|dts|ddp?)(?:[257] [01])?)(?=$|[ -])/;
const extension = /\.(?:mkv|mp4|m4v|avi|ts|m2ts|mov|webm|mpg|mpeg|vob|wmv)$/i;

function words(text: string) {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[–—−]/g, '-')
    .replace(/[^a-zа-я0-9×-]+/g, ' ')
    .replace(/ ?-+ ?/g, '-')
    .replace(/([a-zа-я0-9])([sс]\d{1,2}[eе]p?\d)/g, '$1 $2')
    .replace(/(\d)[ -]?(?:й|я|ый|ой|ая|st|nd|rd|th)(?=$|[ -])/g, '$1')
    .trim();
}

// Read only seasons from directories and torrent titles. "S02E01-E12"
// describes the whole pack, so its first episode must never leak into a file.
function readSeason(text: string) {
  if (seasonRange.test(text)) return;
  let season: number | undefined;
  const rest = text.replace(seasonMarker, (_, before, after) => {
    const value = Number(before || after);
    season = season === undefined || season === value ? value : NaN;
    return ' ';
  });
  if (season !== undefined && Number.isFinite(season))
    return { season, rest: rest.trim().replace(/ +/g, ' ') };
}

function numbered(value: string, season?: number): Episode | undefined {
  const match =
    /^(\d{1,4})(?:v\d{1,2})?(?:(?:[ -]?(?:ep?|е)|-)(\d{1,4}))?(?=$|[ -])/.exec(
      value,
    );
  if (!match) return;
  const first = Number(match[1]);
  const last = Number(match[2]) || undefined;
  if (first >= 1900 && first <= 2099) return;
  if (last !== undefined && (last <= first || last - first > 99)) return;
  return { season, first, last };
}

function parse(path: string, packSeason?: number): Episode | undefined {
  if (typeof path !== 'string' || !path || path.length > 4096) return;
  const parts = path.split(/[\\/]/);
  const name = parts.pop()!.replace(extension, '');
  const text = words(name);
  if (!text || extra.test(text)) return;
  let folderSeason: number | undefined;
  for (let i = parts.length - 1; i >= 0; i--) {
    const segment = words(parts[i]);
    if (extra.test(segment)) return;
    if (folderSeason === undefined)
      folderSeason = specials.test(segment) ? 0 : readSeason(segment)?.season;
  }
  const local = readSeason(text);
  const rest = local?.rest ?? text;
  const special = specials.exec(rest);
  const season = local?.season ?? (special ? 0 : (folderSeason ?? packSeason));
  const suffix =
    /(?:^|[ -])(\d{1,4}(?:-\d{1,4})?)[ -]?(?:серия|серии|эпизод|episode)(?=$|[ -])/.exec(
      rest,
    );
  const marker = episodeMarker.exec(rest);
  if (marker) {
    const after = rest.slice(marker.index + marker[0].length);
    const episode = numbered(after, season);
    // In "3 серия.1080p" the same word also looks like a prefix for 1080.
    // Prefer a valid prefix in ambiguous titles such as "24.серия 3".
    if (
      suffix &&
      suffix.index < marker.index &&
      (!episode || technical.exec(after)?.index === 0)
    )
      return numbered(suffix[1], season) ?? episode;
    return episode;
  }
  const cross = crossMarker.exec(rest);
  if (cross)
    return numbered(
      rest.slice(cross.index + cross[0].length),
      Number(cross[1]),
    );
  if (suffix) return numbered(suffix[1], season);
  if (special)
    return numbered(
      rest.slice(special.index + special[0].length).replace(/^[ -]/, ''),
      0,
    );
  return unmarked(name, rest, parts, season);
}

function unmarked(
  name: string,
  rest: string,
  parts: string[],
  season?: number,
): Episode | undefined {
  // Only fall back to unmarked numbers after ruling out disc labels, dates,
  // channel layouts and technical tags. Never guess from the row index.
  if (
    /(?:^|[ -])(?:part|часть|диск|disk|disc|cd|dvd|vol|том|сезоны?|seasons?|[sс]\d+)(?=$|[ -]|\d)/.test(
      rest,
    ) ||
    /(?:^|\D)(?:\d{1,2}[.-]\d{1,2}[.-](?:19|20)\d{2}|(?:19|20)\d{2}[.-]\d{1,2}[.-]\d{1,2})(?:$|\D)/.test(
      name,
    )
  )
    return;
  const counted = /(?:^|[ -])(\d{1,4}) (?:из|of) (\d{1,4})(?=$|[ -])/.exec(
    rest,
  );
  if (counted && Number(counted[1]) <= Number(counted[2]))
    return numbered(counted[1], season);
  if (/(?:^|[ -])(?:из|of) \d/.test(rest)) return;
  const clean = rest
    .replace(/(?:^|[ -])[257] [01]$/, '')
    .split(technical, 1)[0]
    .trim();
  const range = /(?:^|-)(\d{1,3}-\d{1,3})(?=$|[ -])/.exec(clean);
  if (range) {
    if (season !== undefined || /^\d{2,3}-\d{2,3}$/.test(range[1]))
      return numbered(range[1], season);
    return;
  }
  const bracket = /\[\s*(\d{1,3}(?:v\d{1,2})?)\s*\]/i.exec(name);
  const dash = /-(\d{2,3}(?:v\d{1,2})?)(?=$|[ -])/.exec(clean);
  const leading = /^(\d{1,4}(?:v\d{1,2})?)(?=$|[ -])/.exec(clean);
  const tail = /(?:^|[ -])(\d{1,4}(?:v\d{1,2})?)$/.exec(clean);
  const middle = /(?:^|[ -])(\d{2,3}(?:v\d{1,2})?)(?= )/.exec(clean);
  const match = bracket || dash || leading || middle || tail;
  if (!match) return;
  const token = match[1].toLowerCase();
  const result = numbered(token, season);
  if (
    !result ||
    !result.first ||
    result.first >= 1900 ||
    [240, 360, 480, 576, 720, 1080, 1440].includes(result.first)
  )
    return;
  if (
    season !== undefined ||
    bracket ||
    dash ||
    token.includes('v') ||
    (clean === token && token.length <= 2) ||
    (leading && (/^0\d$/.test(token) || /^\d{1,2}(?:\.\s+|\s+-\s+)/.test(name)))
  )
    return result;

  // "Show.01.WEB-DL" and "Show.02.WEB-DL" can corroborate one another.
  // "Rocky 2" and "Rocky 3" are not sufficient evidence for a series.
  if (
    (!leading && token.length >= 2) ||
    (leading && /^\d{1,2}[._-]/.test(name))
  ) {
    result.pattern = parts.join('/') + '/' + clean.slice(0, match.index);
    return result;
  }
}

function label(episode: Episode) {
  const { season, first, last } = episode;
  const range = last ? first + '–' + last : String(first);
  if (season === 0) return (last ? 'Спецвыпуски ' : 'Спецвыпуск ') + range;
  return (
    (season ? season + ' сезон ' : '') + range + (last ? ' серии' : ' серия')
  );
}

function titleSeason(title?: string) {
  if (typeof title === 'string' && title.length <= 4096)
    return readSeason(words(title))?.season;
}

export function labelTorrentFiles(
  files: MediaFile[],
  torrentTitle?: string,
  torrentName?: string,
): MediaFile[] {
  const season = titleSeason(torrentTitle) ?? titleSeason(torrentName);
  const patterns = new Map<string, Set<number>>();
  const parsed = files.map((file) => {
    const episode = parse(file.path, season);
    if (episode?.pattern) {
      let numbers = patterns.get(episode.pattern);
      if (!numbers) {
        numbers = new Set();
        patterns.set(episode.pattern, numbers);
      }
      numbers.add(episode.first);
    }
    return episode;
  });
  // Unrelated films may start with numbers. For a leading number with no
  // common show name, require consecutive siblings, e.g. "1.Pilot", "2.Home".
  const confirmed = new Set<string>();
  for (const [pattern, numbers] of patterns) {
    if (numbers.size < 2) continue;
    if (
      !pattern.endsWith('/') ||
      Array.from(numbers).some((n) => numbers.has(n + 1))
    )
      confirmed.add(pattern);
  }
  const counts = new Map<string, number>();
  const labels = parsed.map((episode) => {
    if (!episode || (episode.pattern && !confirmed.has(episode.pattern)))
      return;
    const value = label(episode);
    counts.set(value, (counts.get(value) || 0) + 1);
    return value;
  });
  const variants = new Map<string, number>();
  return files.map((file, index) => {
    let episodeLabel = labels[index];
    if (!episodeLabel) return file;
    if (counts.get(episodeLabel)! > 1) {
      const number = (variants.get(episodeLabel) || 0) + 1;
      variants.set(episodeLabel, number);
      episodeLabel += ' · вариант ' + number;
    }
    return { ...file, episodeLabel };
  });
}

type SavedVideo = Pick<
  SavedHistory,
  'source' | 'title' | 'torrentTitle' | 'fileName' | 'episodeLabel'
>;

// Entries saved by earlier versions have only the original name. Never replace
// a custom title or the title provided by an online service.
export function savedEpisodeLabel(item: SavedVideo) {
  if (item.source) return;
  if (typeof item.episodeLabel === 'string' && item.episodeLabel)
    return item.episodeLabel;
  if (typeof item.fileName !== 'string' || !item.fileName) return;
  const name = item.fileName.split(/[\\/]/).pop()!;
  if (
    item.title !== name &&
    item.title !== name.replace(extension, '') &&
    item.title !== item.fileName
  )
    return;
  const episode = parse(item.fileName, titleSeason(item.torrentTitle));
  if (episode && !episode.pattern) return label(episode);
}

export function displayTitle(item: SavedVideo) {
  return savedEpisodeLabel(item) || item.title;
}
