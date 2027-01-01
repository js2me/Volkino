import {
  action,
  computed,
  makeObservable,
  observable,
  runInAction,
} from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../shared/lib/mobx';
import type { CatalogItem } from '../../../globals/catalog';
import type { FilmixResult } from '../../services/types';
import { isTitle } from '../../services/search-history';
import type { SearchResult, ResultSource } from '../../../shared/types/screens';

interface ReleasePage {
  results: SearchResult[];
  hint?: string;
  notice?: string;
  pending?: boolean;
  unavailable?: boolean;
}

function releaseId(row: SearchResult) {
  const hash = row.magnet?.match(/[?&]xt=urn:btih:([a-z0-9]+)/i);
  return hash ? hash[1].toLowerCase() : row.magnet;
}

const qualities = [
  { value: '2160', label: '4K · 2160p' },
  { value: '1080', label: '1080p / 1080i' },
  { value: '720', label: 'HD · 720p' },
  { value: 'sd', label: 'SD' },
  { value: 'unknown', label: 'Не указано' },
];

// Some trackers omit the quality field or name only the source (e.g. UHD).
export function qualityOf(result: SearchResult) {
  const text = (result.quality || '') + ' ' + result.title;
  const resolution = text.match(
    /(?:^|\D)(?:(2160|1080|720|576|480)[pi]|\d{3,4}\s*[xх×]\s*(2160|1080|720|576|480))(?!\d)/i,
  );
  if (resolution) {
    const height = resolution[1] || resolution[2];
    return Number(height) < 720 ? 'sd' : height;
  }
  if (/\b(?:4k|uhd)\b/i.test(text)) return '2160';
  if (/\b(?:full[ .-]?hd|fhd)\b/i.test(text)) return '1080';
  if (/\bsd\b/i.test(text)) return 'sd';
  return 'unknown';
}

/** Search and details share a result list. Its filters live as long as the response. */
export abstract class TorrentResultsVM extends VM {
  results: SearchResult[];
  private searchRevision = 0;

  constructor(params: ViewModelParams) {
    super(params);
    this.results = this.globals.state.results;
    makeObservable(this, {
      results: observable.ref,
      tabs: computed,
      activeSource: computed,
      switchSource: action,
      retryFilmix: action.bound,
      savePosition: action,
      status: computed,
      pending: computed,
      error: computed,
      notice: computed,
      refresh: action.bound,
      availableQualities: computed,
      sorted: computed,
      setSort: action,
      setFilters: action,
    });
  }

  get tabs() {
    return this.globals.state.searchStatus?.tabs;
  }
  get activeSource(): ResultSource {
    return this.tabs?.selected || 'torrent';
  }

  protected loadFilmix({
    item,
    restart,
    selected,
  }: {
    item?: CatalogItem | null;
    restart?: boolean;
    selected?: ResultSource;
  } = {}) {
    const { searchStatus: status, query } = this.globals.state;
    if (!status?.route) return;
    if (!restart && status.tabs && !status.tabs.loading) return;
    const direct =
      item?.provider === 'filmix' && /^filmix:[1-9]\d*$/.test(item.id);
    status.tabs = {
      selected: selected ?? status.tabs?.selected,
      positions: status.tabs?.positions || {},
      filmix: direct
        ? [
            {
              id: Number(item.id.slice(7)),
              title: item.title,
              year: item.year,
              originalTitle: item.originalTitle,
            },
          ]
        : [],
      loading: !direct && isTitle(query),
      error: '',
    };
    if (status.tabs.loading) this.requestFilmix();
    else this.autoSelect();
  }

  retryFilmix() {
    const tabs = this.tabs;
    if (!tabs || tabs.loading || !tabs.error) return;
    tabs.error = '';
    tabs.loading = true;
    this.requestFilmix();
    this.focusSource(false);
  }

  private requestFilmix() {
    const tabs = this.tabs;
    const route = this.globals.state.searchStatus?.route;
    if (!tabs || !route) return;
    this.globals.api<{ results: FilmixResult[] }>(
      'filmix/' + route,
      null,
      (error, data) => {
        if (this.unmountSignal.aborted || tabs !== this.tabs) return;
        runInAction(() => {
          tabs.loading = false;
          if (error || !Array.isArray(data?.results))
            tabs.error = error?.message || 'Не удалось получить результаты';
          else tabs.filmix = data.results;
          this.autoSelect();
        });
      },
    );
  }

  private autoSelect() {
    const tabs = this.tabs;
    if (
      !tabs ||
      tabs.selected ||
      this.pending ||
      this.results.length ||
      !tabs.filmix.length
    )
      return;
    const focused = this.root
      ?.querySelector('.result-tabs')
      ?.contains(document.activeElement);
    tabs.selected = 'filmix';
    if (focused) this.focusSource(true);
  }

  savePosition(index: number) {
    if (this.tabs)
      this.tabs.positions[this.activeSource] = {
        index,
        scroll: document.getElementById('main')?.scrollTop || 0,
      };
  }

  protected restorePosition(root: HTMLElement) {
    const position = this.tabs?.positions[this.activeSource];
    if (!position) return false;
    const rows = root.querySelectorAll<HTMLElement>('.result-tabs .torrent');
    const row = rows[Math.min(position.index, rows.length - 1)];
    if (!row) return false;
    row.focus({ preventScroll: true });
    const main = document.getElementById('main');
    if (main) main.scrollTop = position.scroll;
    return true;
  }

  private focusSource(rows: boolean) {
    this.afterRender((root) => {
      if (rows && this.restorePosition(root)) return;
      const first =
        rows &&
        root.querySelector<HTMLElement>(
          '.result-tabs .torrent, .result-tabs .release-status button',
        );
      (
        first ||
        root.querySelector<HTMLElement>('.result-tabs [aria-selected="true"]')
      )?.focus();
    });
  }

  switchSource(source: ResultSource, fromRow = false) {
    if (!this.tabs) return;
    const active = document.activeElement;
    const index =
      active && this.root
        ? Array.from(
            this.root.querySelectorAll('.result-tabs .torrent'),
          ).indexOf(active)
        : -1;
    if (index >= 0) this.savePosition(index);
    this.tabs.selected = source;
    this.focusSource(fromRow);
  }

  openFilmix(item: FilmixResult, index: number) {
    this.savePosition(index);
    this.globals.openFilmix(item.id, item.title);
  }

  get status() {
    return this.globals.state.searchStatus?.text || '';
  }
  get error() {
    return !!this.globals.state.searchStatus?.error;
  }
  get pending() {
    return !!this.globals.state.searchStatus?.pending;
  }
  get notice() {
    return this.globals.state.searchStatus?.notice || '';
  }

  refresh() {
    const route = this.globals.state.searchStatus?.route;
    if (route && !this.pending) this.loadReleases(route, { refresh: true });
  }

  private resultFocus() {
    const active = document.activeElement;
    const list = this.root?.querySelector('#search-results');
    if (!active || !list?.contains(active)) return;
    const index = active.classList.contains('torrent')
      ? Array.from(list.querySelectorAll('.torrent')).indexOf(active)
      : -1;
    const row = this.sorted[index];
    return { active, key: row ? releaseId(row) : '' };
  }

  protected loadReleases(
    route: string,
    options: {
      refresh?: boolean;
      resetFilters?: boolean;
      onFirst?: () => void;
    } = {},
  ) {
    const revision = ++this.searchRevision;
    const origin = document.activeElement;
    // Catalog metadata can refine a query while a preview row is focused.
    const before = this.resultFocus();
    const session = this.globals.state;
    const previous = session.searchStatus;
    const same = previous?.route === route;
    const resume = same && previous.pending && !options.refresh;
    if (!same) this.results = [];
    session.results = this.results;
    session.searchStatus = {
      ...(options.resetFilters ? {} : previous),
      tabs: same ? previous?.tabs : undefined,
      route,
      pending: true,
      error: false,
      text: 'Ищем раздачи…',
      notice: this.results.length ? 'Обновляем список…' : '',
    };
    const request = (wait: boolean) => {
      const suffix = wait
        ? '&wait=1'
        : '&preview=1' + (options.refresh ? '&refresh=1' : '');
      this.globals.api<ReleasePage>(route + suffix, null, (error, data) => {
        if (revision !== this.searchRevision || this.unmountSignal.aborted)
          return;
        runInAction(() => {
          const active = document.activeElement;
          const focus = active === document.body ? before : this.resultFocus();
          const valid = !error && Array.isArray(data?.results);
          const pending = valid && !!data.pending && !wait;
          const failed = !valid || !!data.unavailable;
          if (valid && (!failed || data.results.length))
            this.results = data.results;
          const kept = failed && this.results.length > 0;
          const message = valid ? data.hint : error?.message;
          const fallback = 'Поиск раздач временно недоступен.';
          const text = failed
            ? message && !/HTTP|[<>]|https?:\/\//i.test(message)
              ? message
              : fallback
            : data.hint || 'Раздачи не найдены.';
          session.results = this.results;
          session.searchStatus = {
            ...session.searchStatus,
            route,
            pending,
            error: failed && !kept,
            text,
            notice: kept
              ? 'Не удалось обновить список. Оставлены предыдущие результаты.'
              : data?.notice,
          };
          this.autoSelect();
          if (focus && this.activeSource === 'torrent') {
            this.afterRender((root) => {
              if (
                document.activeElement !== document.body &&
                (document.activeElement !== focus.active ||
                  (!focus.key &&
                    !focus.active.classList.contains('release-refresh')))
              )
                return;
              const rows = root.querySelectorAll<HTMLButtonElement>(
                '#search-results .torrent',
              );
              const selected = focus.key
                ? this.sorted.findIndex((row) => releaseId(row) === focus.key)
                : -1;
              (
                rows[selected] ||
                rows[0] ||
                root.querySelector<HTMLElement>(
                  '#torrent-quality, .release-status button',
                ) ||
                root.querySelector<HTMLElement>('#torrent-tab')
              )?.focus();
            });
          } else if (!wait && (active === origin || active === document.body))
            options.onFirst?.();
          if (pending) request(true);
        });
      });
    };
    request(!!resume && !!this.results.length);
  }

  get sort() {
    return this.globals.state.sort;
  }
  get quality() {
    return this.globals.state.searchStatus?.quality || '';
  }
  get seeded() {
    return !!this.globals.state.searchStatus?.seeded;
  }
  get availableQualities() {
    const found = new Set(this.results.map(qualityOf));
    return qualities.filter(
      (option) => found.has(option.value) || option.value === this.quality,
    );
  }
  get sorted() {
    const { quality, seeded } = this;
    const matches = this.results.filter(
      (item) =>
        (!seeded || item.seeders > 0) &&
        (!quality || qualityOf(item) === quality),
    );
    return this.sort === 'size'
      ? matches.sort(
          (a, b) =>
            this.globals.sizeNumber(a.size) - this.globals.sizeNumber(b.size),
        )
      : matches;
  }
  setSort(sort: string) {
    this.globals.state.sort = sort;
  }
  setFilters(quality: string, seeded: boolean) {
    const status = this.globals.state.searchStatus;
    if (status) {
      status.quality = quality;
      status.seeded = seeded;
    }
  }

  abstract openTorrent(result: SearchResult, index: number): void;
}
