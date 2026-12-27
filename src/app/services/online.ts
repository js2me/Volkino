import type { MediaFile } from './types';
import { isTitle } from './search-history';

// A catalog may supply a long search alias or a URL in place of a title.
export function onlineTitle(value?: string) {
  const title = value?.trim().replace(/\s+/g, ' ') || '';
  if (/(?:magnet:|:\/\/)/i.test(title)) return '';
  const term = title
    .slice(0, 160)
    .replace(/[\ud800-\udbff]$/, '')
    .trim();
  return isTitle(term) ? term : '';
}

export const providers = [
  'culture',
  'archive',
  'anilibria',
  'jellyfin',
  'emby',
] as const;
export type OnlineProvider = (typeof providers)[number];
export type Library = 'jellyfin' | 'emby';
export type Libraries = Partial<
  Record<Library, { address: string; username: string }>
>;
export const providerNames: Record<OnlineProvider, string> = {
  culture: 'Культура.РФ',
  archive: 'Internet Archive',
  anilibria: 'AniLibria',
  jellyfin: 'Jellyfin',
  emby: 'Emby',
};
export function isLibrary(provider: OnlineProvider): provider is Library {
  return provider === 'jellyfin' || provider === 'emby';
}

export interface OnlineRef {
  provider: OnlineProvider;
  id: string;
}
export interface OnlineResult {
  id: string;
  title: string;
  year?: string;
  type?: 'movie' | 'tv';
  description?: string;
}
export interface TitleRating {
  name: string;
  value: number;
  scale: number;
  unit?: '%';
  date?: string;
  votes?: number;
}
export interface TitleSummary {
  description: string;
  ratings: TitleRating[];
  facts: { label: string; value: string }[];
  director?: string;
}
export interface OnlinePost {
  title: string;
  titleKey?: string;
  year?: string;
  originalTitle?: string;
  info?: TitleSummary;
  isSeries: boolean;
  files: MediaFile[];
}
export interface OnlinePage {
  results: OnlineResult[];
  hint?: string;
  error?: string;
}
export interface OnlineSession {
  origin: 'search' | 'details';
  query: string;
  original?: string;
  filter: OnlineProvider | 'all';
  pages: Partial<Record<OnlineProvider, OnlinePage>>;
  selection?: OnlineRef & { scroll: number };
}

// Only stable, provider-scoped references go to history. Playback URLs expire.
export function onlineKey(ref: OnlineRef) {
  return 'online:' + ref.provider + ':' + ref.id;
}
export function validRef(ref?: OnlineRef): ref is OnlineRef {
  return (
    !!ref &&
    providers.includes(ref.provider) &&
    typeof ref.id === 'string' &&
    /^[a-z0-9_-][a-z0-9_.-]{0,159}$/i.test(ref.id)
  );
}
export function qualityFor(file: MediaFile, limit: number) {
  if (!limit || !file.qualities?.length) return 0;
  const sorted = file.qualities.slice().sort((a, b) => b - a);
  return (
    sorted.find((quality) => quality <= limit) || sorted[sorted.length - 1]
  );
}
