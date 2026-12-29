import { key, watchState } from './history';
import type { OnlineRef } from './online';
import type { FilmixPost, MediaFile, SavedHistory } from './types';

function folder(file: MediaFile) {
  const path = file.path.replace(/\\/g, '/');
  return path.slice(0, path.lastIndexOf('/') + 1);
}

/** A previously selected voice may still exist for a different episode. */
export function previousFilmixFile(
  post: FilmixPost,
  filmixId: number,
  history: SavedHistory[],
  resume?: SavedHistory,
) {
  if (!resume && !post.isSeries) return;
  for (const item of resume ? [resume] : history) {
    if (
      !resume &&
      (item.source !== 'filmix' ||
        item.filmixId !== filmixId ||
        watchState(item) === 'opened')
    )
      continue;
    const versions = post.files.filter((file) => file.id === item.fileId);
    if (versions.length)
      return versions.find((file) => file.voice === item.voice) || versions[0];
  }
}

/** Files use the order of the list, history the order of the last playback. */
export function episodeSuggestion(
  files: MediaFile[],
  history: SavedHistory[],
  scope: {
    source: 'torrent' | 'filmix' | 'online';
    hash: string;
    filmixId: number;
    online?: OnlineRef;
  },
) {
  if (!history.length || !files.length) return;
  const byKey = new Map(
    files.map((file) => [key({ ...scope, fileId: file.id }), file] as const),
  );
  const watched = new Map<MediaFile, SavedHistory>();
  let last: MediaFile | undefined;
  for (const item of history) {
    const file = byKey.get(key(item));
    if (!file || watchState(item) === 'opened') continue;
    if (!last) last = file;
    watched.set(file, item);
  }
  if (!last) return;
  const directory = folder(last);
  for (let index = files.indexOf(last); index < files.length; index++) {
    const file = files[index];
    if (scope.source === 'torrent' && folder(file) !== directory) continue;
    const item = watched.get(file);
    if (item && watchState(item) === 'finished') continue;
    return { file, position: item?.position || 0 };
  }
}

/** Resolve within a single release. Filmix has several voices for each ID. */
export function nextEpisode(
  current: SavedHistory,
  files: MediaFile[],
  history: SavedHistory[],
) {
  if (current.source === 'filmix') {
    const versions = new Map<number, MediaFile>();
    for (const file of files) {
      if (!versions.has(file.id) || file.voice === current.voice)
        versions.set(file.id, file);
    }
    files = Array.from(versions.values()).sort((a, b) => a.id - b.id);
  } else if (!current.source) {
    // Don't turn a trailer or another movie in a collection into an episode.
    const currentFile = files.find((file) => file.id === current.fileId);
    const edition = currentFile?.episodeLabel?.split(' · ')[0];
    files = files.filter(
      (file) =>
        file.episodeLabel &&
        (file === currentFile || file.episodeLabel.split(' · ')[0] !== edition),
    );
  }
  if (!files.some((file) => file.id === current.fileId)) return null;
  const suggestion = episodeSuggestion(
    files,
    [current, ...history.filter((item) => key(item) !== key(current))],
    {
      source: current.source || 'torrent',
      hash: current.hash,
      filmixId: current.filmixId || 0,
      online: current.online,
    },
  );
  if (!suggestion) return null;
  // Persist only stable metadata. Never save stream URLs or access tokens.
  const { id, path, episodeLabel, season, voice } = suggestion.file;
  return { id, path, episodeLabel, season, voice };
}
