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
import { watchState } from '../../../app/services/history';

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
  get continueWatching() {
    return this.globals
      .history()
      .filter((item) => watchState(item) === 'watching')
      .slice(0, 8);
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
