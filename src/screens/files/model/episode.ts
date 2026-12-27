import { key, watchState } from '../../../app/services/history';
import type { OnlineRef } from '../../../app/services/online';
import type {
  FilmixPost,
  MediaFile,
  SavedHistory,
} from '../../../app/services/types';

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
