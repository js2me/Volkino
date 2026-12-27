import { action, computed, makeObservable, observable } from 'mobx';
import type { CatalogItem } from './catalog';

export type WatchlistFilter = 'all' | CatalogItem['type'];
export type WatchlistSort = 'added' | 'title' | 'year';
export const watchlistLimit = 200;
const storageKey = 'tw-watchlist';

function text(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

// Keep a self-contained card, never the full API response or playback links.
function snapshot(value: unknown): CatalogItem | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<CatalogItem>;
  const { id, type } = item;
  const title = text(item.title, 500);
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    id.length > 120 ||
    !title ||
    (type !== 'movie' && type !== 'tv')
  )
    return null;

  const filmix =
    /^filmix:[1-9]\d{0,9}$/.test(id) && Number(id.slice(7)) <= 2147483647;
  if (!filmix && (id.startsWith('filmix:') || item.provider === 'filmix'))
    return null;
  const poster = text(item.poster, 1024);
  return {
    id,
    title,
    type,
    provider: filmix ? 'filmix' : text(item.provider, 60),
    year: text(item.year, 16),
    rating: text(item.rating, 12),
    poster: /^\/(?:[\w-]+-)?poster\?|^\/mock\/poster\//.test(poster)
      ? poster
      : filmix
        ? '/filmix-poster?id=' + id.slice(7)
        : '',
    originalTitle: text(item.originalTitle, 500),
    searchTitle: text(item.searchTitle, 500),
    metadata: text(item.metadata, 500),
    description: text(item.description, 4000),
  };
}

export function readWatchlist(value: unknown) {
  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(value)) return items;
  for (const entry of value) {
    const item = snapshot(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
    if (items.length === watchlistLimit) break;
  }
  return items;
}

export class Watchlist {
  items: CatalogItem[] = [];
  filter: WatchlistFilter = 'all';
  sort: WatchlistSort = 'added';
  selectedId = '';
  selectedIndex = 0;
  scroll = 0;

  constructor() {
    makeObservable(this, {
      items: observable.ref,
      filter: observable,
      sort: observable,
      ids: computed,
      visible: computed,
      load: action,
      complete: action,
      toggle: action,
      setFilter: action,
      setSort: action,
    });
  }

  get ids() {
    return new Set(this.items.map((item) => item.id));
  }

  get visible() {
    const items = this.items.filter(
      (item) => this.filter === 'all' || item.type === this.filter,
    );
    if (this.sort === 'title')
      items.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    if (this.sort === 'year')
      items.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    return items;
  }

  setFilter(filter: WatchlistFilter) {
    this.filter = filter;
    this.resetSelection();
  }

  setSort(sort: WatchlistSort) {
    this.sort = sort;
    this.resetSelection();
  }

  private resetSelection() {
    this.selectedId = '';
    this.selectedIndex = 0;
    this.scroll = 0;
  }

  load() {
    try {
      this.items = readWatchlist(
        JSON.parse(localStorage.getItem(storageKey) || '[]'),
      );
    } catch {
      this.items = [];
    }
  }

  private persist(items: CatalogItem[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
      this.items = items;
      return true;
    } catch {
      return false;
    }
  }

  // A viewer can bookmark a card before its description has arrived.
  complete(item: CatalogItem) {
    if (!item.description) return;
    const index = this.items.findIndex((card) => card.id === item.id);
    if (index < 0 || this.items[index].description) return;
    const previous = this.items[index];
    const card = snapshot({
      ...previous,
      description: item.description,
      poster: item.poster || previous.poster,
      metadata: item.metadata || previous.metadata,
      originalTitle: item.originalTitle || previous.originalTitle,
      searchTitle: item.searchTitle || previous.searchTitle,
    });
    if (!card) return;
    const items = this.items.slice();
    items[index] = card;
    this.persist(items);
  }

  toggle(item: CatalogItem) {
    const saved = this.ids.has(item.id);
    if (!saved && this.items.length >= watchlistLimit)
      return (
        'В списке уже ' +
        watchlistLimit +
        ' карточек. Уберите одну, чтобы добавить новую.'
      );
    const card = snapshot(item);
    if (!card) return 'Не удалось сохранить эту карточку.';
    const items = saved
      ? this.items.filter((entry) => entry.id !== item.id)
      : [card, ...this.items];
    if (!this.persist(items))
      return 'Не удалось изменить список. Хранилище устройства недоступно или заполнено.';
    if (!saved) {
      if (this.filter !== 'all' && this.filter !== item.type)
        this.setFilter('all');
      this.selectedId = item.id;
      this.selectedIndex = this.visible.indexOf(card);
      this.scroll = 0;
    } else if (!this.visible.length) {
      this.setFilter('all');
    }
    return '';
  }
}
