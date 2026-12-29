import { action, makeObservable, observable, runInAction } from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { TorrentResultsVM } from '../../../app/ui/torrent-results/model';
import {
  preferredTitle,
  titleSearchParams,
  type CatalogItem,
} from '../../../globals/catalog';
import type { SearchResult } from '../../../shared/types/screens';

export class DetailsVM extends TorrentResultsVM {
  item: CatalogItem | null;
  loading = false;
  status: string;
  error: boolean;
  private request = 0;
  constructor(params: ViewModelParams) {
    super(params);
    this.item = this.globals.detailItem;
    this.loading =
      this.globals.detailsNeedsLoad &&
      (!this.item?.provider ||
        ['filmix', 'vilkadb'].includes(this.item.provider));
    this.status = this.globals.state.searchStatus?.text || '';
    this.error = !!this.globals.state.searchStatus?.error;
    makeObservable(this, {
      item: observable.ref,
      loading: observable,
      status: observable,
      error: observable,
      runSearch: action.bound,
      openTorrent: action.bound,
      filmix: action.bound,
      back: action.bound,
    });
  }
  protected didMount() {
    const item = this.item;
    if (!item) return;
    const status = this.globals.state.searchStatus;
    // Opening Filmix can interrupt either request. On BACK, restart only
    // unfinished requests and keep any results the viewer already filtered.
    if (status?.pending || (!status && item.provider !== 'filmix'))
      this.runSearch();
    if (this.globals.detailsNeedsLoad) this.loadDetails(item);
    this.afterRender((root) => {
      if (this.globals.restoreOnlineFocus(root)) return;
      const rows = root.querySelectorAll<HTMLButtonElement>(
        '#search-results .torrent',
      );
      (
        rows[Math.min(this.globals.detailTorrentIndex, rows.length - 1)] ||
        root.querySelector<HTMLButtonElement>('button')
      )?.focus();
      const main = document.getElementById('main');
      if (main) main.scrollTop = this.globals.detailScroll;
    });
  }
  private loadDetails(item: CatalogItem) {
    if (!this.loading) {
      this.globals.detailsNeedsLoad = false;
      return;
    }
    this.globals.api<CatalogItem>(
      'catalog/item?key=' + encodeURIComponent(item.id),
      null,
      (error, data) => {
        if (this.unmountSignal.aborted) return;
        runInAction(() => {
          this.globals.detailsNeedsLoad = false;
          if (error) {
            this.loading = false;
            return;
          }
          this.item = {
            ...item,
            ...data,
            type: data.type || item.type,
            poster: data.poster || item.poster,
            description: data.description || item.description,
          };
          this.globals.detailItem = this.item;
          this.loading = false;
          this.globals.watchlist.complete(this.item);
          const query = preferredTitle(this.item);
          if (
            query !== this.globals.state.query ||
            titleSearchParams(item) !== titleSearchParams(this.item)
          ) {
            this.globals.state.query = query;
            if (item.provider !== 'filmix') this.runSearch();
          }
        });
      },
    );
  }
  runSearch(fromButton = false) {
    const request = ++this.request;
    this.results = [];
    this.status = 'Ищем раздачи…';
    this.error = false;
    this.saveResults(true);
    this.globals.api<{ results: SearchResult[]; hint?: string }>(
      'search?q=' +
        encodeURIComponent(this.globals.state.query) +
        (this.item ? titleSearchParams(this.item) : ''),
      null,
      (error, data) => {
        if (this.unmountSignal.aborted || request !== this.request) return;
        runInAction(() => {
          this.results = error ? [] : data.results;
          this.status = error
            ? 'Поиск раздач временно недоступен.'
            : data.hint || 'Раздачи не найдены.';
          this.error = !!error;
          this.saveResults();
          if (fromButton)
            this.afterRender((root) => {
              if (document.activeElement !== document.body) return;
              (
                root.querySelector<HTMLElement>(
                  '.release-status button, #search-results .torrent',
                ) || root.querySelector<HTMLElement>('.title-info-toggle')
              )?.focus();
            });
        });
      },
    );
  }
  private saveResults(pending = false) {
    const { quality, seeded } = this.globals.state.searchStatus || {};
    this.globals.state.results = this.results;
    this.globals.state.searchStatus = {
      text: this.status,
      error: this.error,
      pending,
      quality,
      seeded,
    };
  }
  openTorrent(result: SearchResult, index: number) {
    this.globals.detailScroll = document.getElementById('main')?.scrollTop || 0;
    this.globals.detailTorrentIndex = index;
    this.globals.openTorrentLink(result.magnet, result.title);
  }
  filmix() {
    if (this.item?.provider === 'filmix')
      this.globals.openFilmix(Number(this.item.id.slice(7)), this.item.title);
    else if (this.item)
      this.globals.filmixSearch(preferredTitle(this.item), this.item);
  }
  back() {
    this.globals.change(this.globals.detailOrigin);
  }
}
