import { nextEpisode } from '../../../app/services/episode';
import {
  labelTorrentFiles,
  savedEpisodeLabel,
} from '../../../app/services/episode-labels';
import { key, watchState } from '../../../app/services/history';
import type {
  EpisodeHint,
  MediaFile,
  SavedHistory,
  Torrent,
} from '../../../app/services/types';

export type ContinueItem = SavedHistory & { isNext?: boolean };
export type EpisodeList = {
  files: MediaFile[];
  isSeries?: boolean;
  torrent?: Torrent;
};

function withPoster(item: ContinueItem): ContinueItem {
  return !item.poster && item.source === 'filmix'
    ? { ...item, poster: '/filmix-poster?id=' + item.filmixId }
    : item;
}

function nextCard(
  item: SavedHistory,
  file: EpisodeHint,
  history: SavedHistory[],
): ContinueItem | undefined {
  if (
    !Number.isSafeInteger(file.id) ||
    file.id < 1 ||
    typeof file.path !== 'string'
  )
    return;
  const id = key({ ...item, fileId: file.id });
  const saved = history.find((entry) => key(entry) === id);
  if (saved && watchState(saved) === 'finished') return;
  if (saved && watchState(saved) === 'watching') return withPoster(saved);
  return withPoster({
    ...item,
    fileId: file.id,
    fileName: file.path,
    title: file.path.split(/[\\/]/).pop() || file.path,
    season: file.season,
    voice: file.voice,
    episodeLabel: file.episodeLabel,
    downloadId: undefined,
    completed: false,
    position: 0,
    duration: 0,
    nextEpisode: undefined,
    isNext: true,
  });
}

export function resolveLegacy(
  item: SavedHistory,
  data: EpisodeList,
  history: SavedHistory[],
) {
  if (!Array.isArray(data?.files) || (item.source && !data.isSeries)) return;
  const files = item.source
    ? data.files
    : labelTorrentFiles(data.files, item.torrentTitle, data.torrent?.name);
  const next = nextEpisode(item, files, history);
  return next ? nextCard(item, next, history) : undefined;
}

function lookup(item: SavedHistory) {
  if (item.source === 'filmix') return 'filmix/post?id=' + item.filmixId;
  if (item.source === 'online' && item.online)
    return (
      'online/post?provider=' +
      item.online.provider +
      '&id=' +
      encodeURIComponent(item.online.id)
    );
  // Read existing TorrServer metadata only. Never add a torrent in the background.
  return 'status?hash=' + encodeURIComponent(item.hash);
}

export function candidates(history: SavedHistory[]) {
  const result: { item: SavedHistory; card?: ContinueItem; route?: string }[] =
    [];
  const seen = new Set<string>();
  let count = 0;
  let lookups = 0;
  for (const item of history) {
    const state = watchState(item);
    if (state === 'opened') continue;
    // Unrelated films in a single torrent must retain separate progress.
    const series = item.source
      ? (item.isSeries ?? item.online?.provider !== 'archive')
      : savedEpisodeLabel(item);
    const group = series ? key({ ...item, fileId: 0 }) : key(item);
    if (seen.has(group)) continue;
    seen.add(group);
    const card =
      state === 'watching'
        ? withPoster(item)
        : item.nextEpisode && nextCard(item, item.nextEpisode, history);
    if (card) {
      result.push({ item, card });
      if (++count === 8) break;
    } else if (
      series &&
      lookups < 8 &&
      (item.nextEpisode === undefined ||
        // An ongoing online show can acquire new episodes after the last visit.
        (item.isSeries &&
          item.nextEpisode === null &&
          Date.now() - item.updated > 3 * 60 * 60 * 1000))
    ) {
      result.push({ item, route: lookup(item) });
      lookups++;
    }
  }
  return result;
}
