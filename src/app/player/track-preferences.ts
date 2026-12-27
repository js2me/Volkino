import type { SavedHistory } from '../services/types';
import { onlineKey } from '../services/online';

interface Track {
  label?: string;
  language?: string;
}

interface Choice {
  label: string;
  language: string;
  occurrence: number;
}

export interface TrackPreferences {
  audio?: Choice;
  subtitles?: Choice | 'off';
}

export function trackScope(identity: Partial<SavedHistory>) {
  if (identity.source === 'online' && identity.online)
    return onlineKey(identity.online);
  if (identity.source === 'filmix')
    return identity.filmixId
      ? 'filmix:' + JSON.stringify([identity.filmixId, identity.voice || ''])
      : '';
  return identity.hash ? 'torrent:' + identity.hash.toLowerCase() : '';
}

function normalize(value?: string) {
  return (value || '').trim().toLowerCase();
}

function metadata(track: Track) {
  const language = normalize(track.language);
  return {
    label: normalize(track.label),
    language: language === 'und' || language === '(null)' ? '' : language,
  };
}

export function trackChoice(tracks: Track[], index: number): Choice {
  const choice = metadata(tracks[index]);
  const occurrence = tracks.slice(0, index).filter((track) => {
    const candidate = metadata(track);
    return (
      candidate.label === choice.label && candidate.language === choice.language
    );
  }).length;
  return { ...choice, occurrence };
}

export function findTrack(tracks: Track[], choice: Choice) {
  let occurrence = 0;
  for (let i = 0; i < tracks.length; i++) {
    const candidate = metadata(tracks[i]);
    if (
      candidate.label === choice.label &&
      candidate.language === choice.language &&
      occurrence++ === choice.occurrence
    )
      return i;
  }
  // If an episode omits metadata, only fall back to an unambiguous match.
  const partial = tracks
    .map(metadata)
    .map((candidate, i) =>
      (choice.label &&
        candidate.label === choice.label &&
        (!choice.language || !candidate.language)) ||
      (choice.language &&
        candidate.language === choice.language &&
        (!choice.label || !candidate.label))
        ? i
        : -1,
    )
    .filter((i) => i >= 0);
  return partial.length === 1 ? partial[0] : -1;
}

export class TrackPreferenceStore {
  private memory = new Map<string, TrackPreferences>();

  read(scope: string): TrackPreferences {
    if (!scope) return {};
    const cached = this.memory.get(scope);
    if (cached) return cached;
    try {
      return (
        JSON.parse(localStorage.getItem('tw-tracks:' + scope) || '{}') || {}
      );
    } catch {
      return {};
    }
  }

  write(scope: string, preferences: TrackPreferences) {
    if (!scope) return;
    this.memory.set(scope, preferences);
    try {
      localStorage.setItem('tw-tracks:' + scope, JSON.stringify(preferences));
    } catch {}
  }
}
