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
  constructor(params: ViewModelParams) {
    super(params);
    this.item = this.globals.detailItem;
    this.loading =
      this.globals.detailsNeedsLoad &&
      (!this.item?.provider ||
        ['filmix', 'vilkadb'].includes(this.item.provider));
    makeObservable(this, {
      item: observable.ref,
      loading: observable,
      runSearch: action.bound,
      searchByName: action,
      openTorrent: action.bound,
      back: action.bound,
    });
  }
  protected didMount() {
    const item = this.item;
    if (!item) return;
    const status = this.globals.state.searchStatus;
    if (!status || status.pending) this.runSearch();
    else this.loadFilmix({ item });
    if (this.globals.detailsNeedsLoad) this.loadDetails(item);
    this.afterRender((root) => {
      if (this.globals.restoreOnlineFocus(root)) return;
      if (this.restorePosition(root)) return;
      root.querySelector<HTMLButtonElement>('button')?.focus();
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
            this.runSearch();
          }
        });
      },
    );
  }
  runSearch() {
    // A more precise catalog title should not change the user's tab.
    const selected = this.tabs?.selected;
    this.loadReleases(
      'search?q=' +
        encodeURIComponent(this.globals.state.query) +
        (this.item ? titleSearchParams(this.item) : ''),
    );
    this.loadFilmix({ item: this.item, selected });
  }
  searchByName() {
    if (!this.item) return;
    const session = this.globals.state;
    session.query = this.item.title;
    session.results = [];
    session.searchStatus = {
      route: 'search?q=' + encodeURIComponent(session.query),
      pending: true,
      text: 'Ищем раздачи…',
    };
    this.globals.searchFromDetail = false;
    this.globals.change('search');
  }
  openTorrent(result: SearchResult, index: number) {
    this.globals.detailScroll = document.getElementById('main')?.scrollTop || 0;
    this.savePosition(index);
    this.globals.openTorrentLink(result.magnet, result.title);
  }
  back() {
    this.globals.change(this.globals.detailOrigin);
  }
}
