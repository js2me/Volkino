import {
  action,
  computed,
  makeObservable,
  observable,
  runInAction,
} from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../shared/lib/mobx';
import type { HomeData } from '../../../shared/types/screens';
import type { CatalogItem } from '../../../globals/catalog';
import {
  candidates,
  resolveLegacy,
  type ContinueItem,
  type EpisodeList,
} from './continue';
import type { SavedHistory } from '../../../app/services/types';

// Returning from a details page shouldn't refetch the same episode lists.
// Any playback, removal or undo replaces the history array and invalidates it.
const legacyCache = new WeakMap<
  SavedHistory[],
  {
    updated: number;
    cards: Map<SavedHistory, ContinueItem | undefined>;
  }
>();

export class HomeVM extends VM {
  data: HomeData | null = null;
  loading = false;
  error = '';
  private request = 0;
  pickTitle() {
    const items: CatalogItem[] = [];
    this.data?.sections.forEach((section) =>
      items.push(...section.items.slice(0, 18)),
    );
    this.globals.pickTitle('home', items);
  }
  private readonly resolved = observable.map<SavedHistory, ContinueItem>([], {
    deep: false,
  });
  get recent() {
    return candidates(this.globals.history());
  }
  get continueWatching() {
    return this.recent
      .map(({ item, card }) => card || this.resolved.get(item))
      .filter((card): card is ContinueItem => !!card)
      .slice(0, 8);
  }
  private loadLegacy() {
    const history = this.globals.history();
    const cached = legacyCache.get(history);
    const cards =
      cached && Date.now() - cached.updated < 5 * 60 * 1000
        ? cached.cards
        : new Map<SavedHistory, ContinueItem | undefined>();
    if (cards !== cached?.cards)
      legacyCache.set(history, { updated: Date.now(), cards });
    const pending = this.recent.filter(({ route, item }) => {
      const card = cards.get(item);
      if (card) this.resolved.set(item, card);
      return route && !cards.has(item);
    });
    // Leave capacity for the catalog and posters even on older televisions.
    const loadNext = () => {
      const request = pending.shift();
      if (!request?.route || this.unmountSignal.aborted) return;
      const { item } = request;
      this.globals.api<EpisodeList>(request.route, null, (error, data) => {
        if (this.unmountSignal.aborted) return;
        if (!error) {
          const card = resolveLegacy(item, data, history);
          cards.set(item, card);
          if (card) runInAction(() => this.resolved.set(item, card));
        }
        loadNext();
      });
    };
    loadNext();
    loadNext();
  }
  private restoreFocus() {
    this.afterRender((root) => {
      if (this.globals.restoreShuffleFocus()) return;
      const cards = Array.from(
        root.querySelectorAll<HTMLButtonElement>('[data-catalog-id]'),
      );
      (
        cards.find(
          (card) => card.dataset.catalogId === this.globals.state.lastHomeId,
        ) ||
        cards[0] ||
        root.querySelector<HTMLButtonElement>('button') ||
        document.querySelector<HTMLButtonElement>('.home-intro')
      )?.focus();
      const main = document.getElementById('main');
      if (main) main.scrollTop = this.globals.state.homeScroll || 0;
    });
  }

  constructor(params: ViewModelParams) {
    super(params);
    makeObservable(this, {
      data: observable.ref,
      loading: observable,
      recent: computed,
      continueWatching: computed,
      error: observable,
      load: action,
    });
  }
  protected didMount() {
    const cached = this.globals.state.homeData;
    if (cached && Date.now() - cached.updatedAt < 3 * 60 * 60 * 1000) {
      this.data = cached;
      this.restoreFocus();
    } else this.load();
    this.loadLegacy();
  }
  load() {
    const request = ++this.request;
    this.loading = true;
    this.error = '';
    this.globals.api<HomeData>('catalog/home', null, (error, data) => {
      if (this.unmountSignal.aborted || request !== this.request) return;
      runInAction(() => {
        this.loading = false;
        if (error) this.error = error.message;
        else {
          this.data = data;
          this.globals.state.homeData = data;
        }
        this.restoreFocus();
      });
    });
  }
  protected willUnmount() {
    this.request++;
  }
}
