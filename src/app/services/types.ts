import type { HistoryItem, ServerTorrent } from '../../shared/types/screens';
import type { AudioFixMode } from '../audio/graph';
import type { Libraries, OnlineRef } from './online';

export type View =
  | 'home'
  | 'latest'
  | 'catalog'
  | 'search'
  | 'watchlist'
  | 'history'
  | 'downloads'
  | 'torrents'
  | 'settings'
  | 'magnet'
  | 'details'
  | 'filmix-search'
  | 'online'
  | 'files';
export interface Config {
  libraries?: Libraries;
  seekStep?: number;
  audioFix?: AudioFixMode;
  webosAudio?: boolean;
  webosSubtitles?: boolean;
  webosVideoFit?: boolean;
  torrserverMode?: string;
  localCacheSize?: number;
  localPreloadCache?: number;
  localConnectionsLimit?: number;
  torrserverUrl?: string;
  torrserverUsername?: string;
  hasPassword?: boolean;
  searchProvider?: string;
  catalogProvider?: string;
  catalogBrowseProvider?: string;
  jacredUrl?: string;
  hasApiKey?: boolean;
  filmixTransport?: string;
  filmixApiUrl?: string;
  filmixSiteUrl?: string;
  hasFilmixToken?: boolean;
}
export interface MediaFile {
  id: number;
  path: string;
  episodeLabel?: string;
  length: number;
  voice?: string;
  season?: number;
  qualities?: number[];
}
export interface Torrent extends Partial<ServerTorrent> {
  download_speed?: number;
  active_peers?: number;
  connected_seeders?: number;
  preload_size?: number;
  preloaded_bytes?: number;
}
export interface FilmixPost {
  title: string;
  voices: string[];
  seasons: number[];
  maxQuality: number;
  isSeries: boolean;
  files: MediaFile[];
}
export interface FilmixResult {
  id: number;
  title: string;
  year?: string;
  originalTitle?: string;
}
export interface NativePlayback {
  token: string;
  position: number;
  duration: number;
  completed?: boolean;
  closed?: boolean;
  nextFileId?: number;
  sleepUntil?: number;
  error?: string;
}
export type EpisodeHint = Pick<
  MediaFile,
  'id' | 'path' | 'episodeLabel' | 'season' | 'voice'
>;
export type SavedHistory = HistoryItem & {
  completed?: boolean;
  isSeries?: boolean;
  // Undefined on older entries. Null means the source had no further episodes.
  nextEpisode?: EpisodeHint | null;
};

export type FilesRequest =
  | { source: 'online'; online: OnlineRef; title: string; resume?: HistoryItem }
  | { source: 'torrent'; link: string; title: string; resume?: HistoryItem }
  | { source: 'filmix'; id: number; title: string; resume?: HistoryItem };

export interface DownloadStorage {
  total: number;
  free: number;
  used: number;
}

export interface DownloadItem {
  id: string;
  identity: Omit<SavedHistory, 'position' | 'duration' | 'updated'>;
  state: 'queued' | 'downloading' | 'ready' | 'error';
  received: number;
  total: number;
  created: number;
  error: string;
  url: string;
}
