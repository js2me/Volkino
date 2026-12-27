import {
  action,
  computed,
  makeObservable,
  observable,
  reaction,
  runInAction,
} from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../shared/lib/mobx';
import {
  isLibrary,
  providers,
  type OnlinePage,
  type OnlineProvider,
  type OnlineResult,
  type OnlineSession,
} from '../../../app/services/online';
import {
  isTitle,
  loadSearchHistory,
  recentSearches,
  saveSearchHistory,
} from '../../../app/services/search-history';

export class OnlineVM extends VM {
  private readonly session: OnlineSession = this.globals.onlineSession!;
  filter = this.session.filter;
  query = this.session.query;
  pages = this.session.pages;
  private generation = 0;
  private readonly loading = new Set<OnlineProvider>();
  private stopWatching?: () => void;
  constructor(params: ViewModelParams) {
    super(params);
    makeObservable(this, {
      filter: observable,
      query: observable,
      pages: observable.ref,
      visibleProviders: computed,
      submit: action.bound,
      choose: action,
      retry: action,
    });
  }
  protected didMount() {
    this.stopWatching = reaction(
      () => this.globals.config.libraries,
      () => this.loadVisible(),
    );
    this.loadVisible();
    this.afterRender((root) => {
      const selection = this.session.selection;
      if (selection) {
        const row = Array.from(
          root.querySelectorAll<HTMLButtonElement>('.online-result'),
        ).find(
          (button) =>
            button.dataset.provider === selection.provider &&
            button.dataset.id === selection.id,
        );
        if (row) {
          row.focus({ preventScroll: true });
          const main = document.getElementById('main');
          if (main) main.scrollTop = selection.scroll;
          return;
        }
      }
      root.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    });
  }
  protected willUnmount() {
    this.generation++;
    this.stopWatching?.();
  }
  connected(provider: OnlineProvider) {
    return !isLibrary(provider) || !!this.globals.config.libraries?.[provider];
  }
  get visibleProviders() {
    return this.filter === 'all'
      ? providers.filter((source) => this.connected(source))
      : [this.filter];
  }
  choose(filter: OnlineSession['filter'], more = false) {
    this.session.filter = this.filter = filter;
    this.loadVisible();
    if (more)
      this.afterRender((root) =>
        root.querySelector<HTMLButtonElement>('.online-result')?.focus(),
      );
  }
  submit(input: string) {
    const query = input.trim();
    if (query && !isTitle(query)) {
      this.globals.toast(
        'Введите название от 2 до 160 символов или оставьте поле пустым',
      );
      return;
    }
    if (query && this.filter === 'all') {
      const history = loadSearchHistory();
      if (history.enabled) {
        try {
          saveSearchHistory({
            enabled: true,
            items: recentSearches([
              { query, source: 'online' },
              ...history.items,
            ]),
          });
        } catch {
          this.globals.toast('Не удалось сохранить запрос');
        }
      }
    }
    this.generation++;
    this.loading.clear();
    this.session.query = this.query = query;
    this.session.original = undefined;
    this.session.selection = undefined;
    this.session.pages = this.pages = {};
    this.loadVisible();
    this.afterRender((root) =>
      root.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus(),
    );
  }
  private loadVisible() {
    for (const provider of this.visibleProviders)
      if (this.connected(provider) && !this.pages[provider])
        this.load(provider);
  }
  retry(provider: OnlineProvider) {
    this.session.pages = this.pages = { ...this.pages, [provider]: undefined };
    this.load(provider);
    this.afterRender((root) =>
      root.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus(),
    );
  }
  term(provider: OnlineProvider) {
    return provider === 'archive' && this.session.original
      ? this.session.original
      : this.query;
  }
  private load(provider: OnlineProvider) {
    if (this.loading.has(provider)) return;
    this.loading.add(provider);
    const generation = this.generation;
    this.globals.api<OnlinePage>(
      'online/search?provider=' +
        provider +
        '&q=' +
        encodeURIComponent(this.term(provider)),
      null,
      (error, data) => {
        if (generation !== this.generation || this.unmountSignal.aborted)
          return;
        this.loading.delete(provider);
        runInAction(() => {
          this.session.pages = this.pages = {
            ...this.pages,
            [provider]: error ? { results: [], error: error.message } : data,
          };
        });
      },
    );
  }
  open(provider: OnlineProvider, result: OnlineResult) {
    const ref = { provider, id: result.id };
    this.session.selection = {
      ...ref,
      scroll: document.getElementById('main')?.scrollTop || 0,
    };
    this.globals.openOnlineFiles(ref, result.title);
  }
}
