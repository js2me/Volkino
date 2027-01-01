import type { FilmixResult } from '../../app/services/types';
import type { CatalogItem } from '../../globals/catalog';
import type { OnlineRef } from '../../app/services/online';

export interface ScreenAPI {
  <T>(
    route: string,
    body: null,
    done: (error: Error | null, data: T) => void,
  ): void;
}

export interface HistoryItem {
  downloadId?: string;
  hash: string;
  fileId: number;
  title: string;
  fileName: string;
  episodeLabel?: string;
  poster?: string;
  torrentTitle: string;
  link: string;
  position: number;
  duration: number;
  updated: number;
  source?: 'filmix' | 'online';
  online?: OnlineRef;
  filmixId?: number;
  season?: number;
  voice?: string;
  quality?: number;
}

export interface HomeData {
  sections: { id: string; title: string; items: CatalogItem[] }[];
  source?: string;
  updatedAt: number;
  stale?: boolean;
  partial?: boolean;
}

export interface SearchResult {
  title: string;
  magnet: string;
  size: number | string;
  seeders: number;
  tracker: string;
  quality: string;
}

export interface ServerTorrent {
  hash: string;
  title?: string;
  name?: string;
  torrent_size: number;
  stat_string: string;
}

export type ResultSource = 'torrent' | 'filmix';
export interface ResultTabs {
  selected?: ResultSource;
  positions: Partial<Record<ResultSource, { index: number; scroll: number }>>;
  filmix: FilmixResult[];
  loading: boolean;
  error: string;
}

export interface AppSession {
  homeData: HomeData | null;
  homeScroll: number;
  lastHomeId: string | null;
  query: string;
  results: SearchResult[];
  sort: string;
  searchStatus: {
    text: string;
    error?: boolean;
    pending?: boolean;
    route?: string;
    notice?: string;
    quality?: string;
    seeded?: boolean;
    tabs?: ResultTabs;
  } | null;
}
