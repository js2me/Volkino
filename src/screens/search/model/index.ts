import { action, makeObservable, observable, runInAction, set } from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { TorrentResultsVM } from '../../../app/ui/torrent-results/model';
import type { SearchResult } from '../../../shared/types/screens';
import {
  isTitle,
  loadSearchHistory,
  recentSearches,
  saveSearchHistory,
  type RecentSearch,
  type SearchHistory,
} from '../../../app/services/search-history';
import type { FilmixResult } from '../../../app/services/types';

export class SearchVM extends TorrentResultsVM {
  query: string;
  loading = false;
  searched: boolean;
  status = '';
  error = '';
  suggestions: string[] = [];
  history = loadSearchHistory();
  private suggestionTimer?: ReturnType<typeof setTimeout>;
  private suggestionRequest = 0;
  private request = 0;
  protected didMount() {
    const selection = this.globals.state.searchStatus?.selection;
    this.afterRender((root) => {
      if (this.globals.restoreOnlineFocus(root)) return;
      const row =
        selection &&
        root.querySelectorAll<HTMLButtonElement>('#search-results .torrent')[
          selection.index
        ];
      if (row) {
        row.focus({ preventScroll: true });
        const main = document.getElementById('main');
        if (main) main.scrollTop = selection.scroll;
      } else root.querySelector<HTMLInputElement>('#query')?.focus();
    });
  }
  private restoreFocus() {
    this.afterRender((root) => {
      const target = root.querySelector<HTMLButtonElement>(
        '#search-results .torrent, #search-results > button',
      );
      (target || root.querySelector<HTMLInputElement>('#query'))?.focus();
    });
  }

  constructor(params: ViewModelParams) {
    super(params);
    const session = this.globals.state;
    this.query = session.query;
    this.searched = session.results.length > 0 || !!session.searchStatus;
    this.status = session.searchStatus?.text || '';
    this.error = session.searchStatus?.error ? this.status : '';
    makeObservable(this, {
      query: observable,
      loading: observable,
      searched: observable,
      status: observable,
      error: observable,
      suggestions: observable.ref,
      history: observable.ref,
      toggleHistory: action,
      removeRecent: action,
      dismissSuggestions: action,
      setQuery: action,
      search: action,
      filmix: action,
      online: action,
      openTorrent: action,
    });
  }
  private updateHistory(history: SearchHistory) {
    try {
      saveSearchHistory(history);
      this.history = history;
      return true;
    } catch {
      this.globals.toast('Не удалось обновить историю поиска на устройстве');
      return false;
    }
  }
  private remember(source: RecentSearch['source']) {
    if (!this.history.enabled || !isTitle(this.query)) return;
    const items = recentSearches([
      { query: this.query, source },
      ...this.history.items,
    ]);
    this.updateHistory({ enabled: true, items });
  }
  toggleHistory() {
    this.updateHistory({ ...this.history, enabled: !this.history.enabled });
  }
  removeRecent(index?: number) {
    const items =
      index === undefined
        ? []
        : this.history.items.filter((_, i) => i !== index);
    if (!this.updateHistory({ ...this.history, items })) return;
    this.afterRender((root) => {
      const rows = root.querySelectorAll<HTMLButtonElement>('.recent-query');
      const next = rows[Math.min(index ?? 0, rows.length - 1)];
      (next || root.querySelector<HTMLInputElement>('#query'))?.focus();
    });
  }
  repeat(item: RecentSearch) {
    if (item.source === 'filmix') this.filmix(item.query);
    else if (item.source === 'online') this.online(item.query);
    else this.search(item.query);
  }
  setQuery(query: string) {
    this.query = query;
    this.dismissSuggestions();
    const term = query.trim();
    if (!isTitle(term)) return;
    const request = this.suggestionRequest;
    this.suggestionTimer = setTimeout(() => {
      this.globals.api<{ results: FilmixResult[] }>(
        'filmix/search?q=' + encodeURIComponent(term),
        null,
        (error, data) => {
          if (error || request !== this.suggestionRequest) return;
          const titles = data.results
            .map((item) => item.title.trim())
            .filter(Boolean);
          runInAction(() => {
            this.suggestions = Array.from(new Set(titles)).slice(0, 5);
          });
        },
      );
    }, 300);
  }
  dismissSuggestions() {
    clearTimeout(this.suggestionTimer);
    this.suggestionRequest++;
    this.suggestions = [];
  }
  private submit(query: string, source: RecentSearch['source']) {
    this.dismissSuggestions();
    this.query = query.trim();
    if (this.query.length < 2) {
      this.globals.toast('Введите хотя бы два символа');
      return false;
    }
    this.remember(source);
    return true;
  }
  search(query = this.query) {
    if (!this.submit(query, 'torrent')) return;
    const request = ++this.request;
    const submittedQuery = this.query;
    this.loading = true;
    this.searched = true;
    this.error = '';
    this.status = 'Ищем раздачи…';
    this.results = [];
    set(this.globals.state, {
      query: this.query,
      results: [],
      searchStatus: { text: this.status },
    });
    this.globals.api<{ results: SearchResult[]; hint?: string }>(
      'search?q=' + encodeURIComponent(this.query),
      null,
      (error, data) => {
        if (request !== this.request || this.unmountSignal.aborted) return;
        runInAction(() => {
          this.loading = false;
          if (error) {
            this.error = error.message;
            this.status = error.message;
          } else {
            this.results = data.results;
            this.status = data.hint || 'Раздачи не найдены.';
          }
          set(this.globals.state, {
            results: this.results,
            searchStatus: { text: this.status, error: !!error },
          });
          if (submittedQuery === this.query) this.restoreFocus();
        });
      },
    );
  }
  filmix(query = this.query) {
    if (!this.submit(query, 'filmix')) return;
    this.saveQuery();
    this.globals.filmixSearch(this.query);
  }
  online(query = this.query) {
    this.dismissSuggestions();
    this.query = query.trim();
    if (this.query && !isTitle(this.query)) {
      this.globals.toast(
        'Введите название от 2 до 160 символов или оставьте поле пустым',
      );
      return;
    }
    this.remember('online');
    this.saveQuery();
    this.globals.openOnline(this.query);
  }
  private saveQuery() {
    const session = this.globals.state;
    if (session.query !== this.query) {
      session.results = [];
      session.searchStatus = null;
    }
    session.query = this.query;
  }
  openTorrent(result: SearchResult, index: number) {
    const status = this.globals.state.searchStatus;
    if (status)
      status.selection = {
        index,
        scroll: document.getElementById('main')?.scrollTop || 0,
      };
    this.globals.openSearch(result);
  }
  protected willUnmount() {
    this.dismissSuggestions();
    this.request++;
    if (this.loading) this.globals.state.searchStatus = null;
  }
}
