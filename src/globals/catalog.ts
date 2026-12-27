export interface Filters {
  [key: string]: string | number;
  type: 'movie' | 'tv';
  genre: string;
  minRating: number;
  year: string;
  sort: 'popular' | 'newest' | 'rating';
  page: number;
}

export interface CatalogItem {
  id: string;
  title: string;
  type: 'movie' | 'tv';
  year?: string;
  rating?: string;
  poster?: string;
  searchTitle?: string;
  originalTitle?: string;
  provider?: string;
  metadata?: string;
  description?: string;
}

export type DetailOrigin = 'home' | 'catalog' | 'watchlist';

/** Repeated draws visit every distinct card before beginning a new cycle. */
export class TitleShuffle {
  private seen = new Set<string>();
  private last = '';

  pick(items: CatalogItem[]) {
    const unique = new Map(items.map((item) => [item.id, item] as const));
    for (const id of this.seen) {
      if (!unique.has(id)) this.seen.delete(id);
    }
    const all = Array.from(unique.values());
    if (!all.length) return;
    let remaining = all.filter((item) => !this.seen.has(item.id));
    if (!remaining.length) {
      this.seen.clear();
      remaining = all.filter(
        (item) => item.id !== this.last || all.length === 1,
      );
    }
    const item = remaining[Math.floor(Math.random() * remaining.length)];
    this.seen.add(item.id);
    this.last = item.id;
    return item;
  }
}

export type Genres = Record<Filters['type'], { id: string; name: string }[]>;

export interface CatalogData {
  provider?: string;
  source?: string;
  filters: Filters;
  items: CatalogItem[];
  genres: Genres;
  hasMore: boolean;
  stale?: boolean;
  updatedAt: number;
}

export interface CatalogSession {
  provider: string;
  sources: CatalogSource[];
  filters: Filters;
  genres: Genres;
  data: CatalogData | null;
  selectedId: string | null;
  scroll: number;
}

export const sortNames = {
  popular: 'Популярное',
  newest: 'Новее',
  rating: 'По рейтингу',
};

export function createCatalogSession(): CatalogSession {
  return {
    provider: '',
    sources: [],
    filters: {
      type: 'movie',
      genre: '',
      minRating: 0,
      year: '',
      sort: 'popular',
      page: 1,
    },
    genres: { movie: [], tv: [] },
    data: null,
    selectedId: null,
    scroll: 0,
  };
}

export interface CatalogOption {
  id: string;
  name: string;
}
export interface CatalogField {
  key: string;
  label: string;
  options: CatalogOption[];
  optionsByType?: Genres;
  defaultValue: string;
}
export interface CatalogSource {
  id: string;
  name: string;
  note: string;
  fields: CatalogField[];
}
/** The provider-independent contract consumed by the catalogue page. */
export interface CatalogPage {
  sources: CatalogSource[];
  provider: string;
  note: string;
  filters: (CatalogField & { value: string; disabled: boolean })[];
  items: CatalogItem[];
  ready: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  moreError: string;
  hasMore: boolean;
  summary: string;
  selectSource(provider: string): void;
  setFilter(key: CatalogField['key'], value: string): void;
  apply(): void;
  retry(): void;
  loadMore(): void;
  open(item: CatalogItem, scroll: number): void;
  isSaved(id: string): boolean;
  pickTitle(): void;
}

/** Send identity hints only when searching from a selected catalogue card. */
export function titleSearchParams(item: CatalogItem) {
  return (
    '&title=' +
    encodeURIComponent(item.title) +
    '&originalTitle=' +
    encodeURIComponent(item.originalTitle || '') +
    '&year=' +
    encodeURIComponent(item.year || '') +
    '&type=' +
    item.type
  );
}
export function preferredTitle(item: CatalogItem) {
  return item.originalTitle || item.searchTitle || item.title;
}
