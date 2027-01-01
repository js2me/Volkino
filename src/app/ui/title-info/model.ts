import {
  action,
  computed,
  makeObservable,
  observable,
  runInAction,
} from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../shared/lib/mobx';
import { titleSearchParams, type CatalogItem } from '../../../globals/catalog';
import type { TitleSummary, TitleRating } from '../../services/online';

export function titleInfoQuery(
  item: CatalogItem | null | undefined,
  director?: string,
) {
  if (!item || (!item.id && !item.year)) return '';
  return (
    'key=' +
    encodeURIComponent(item.id) +
    titleSearchParams({
      ...item,
      originalTitle: item.originalTitle || item.searchTitle,
    }) +
    (director ? '&director=' + encodeURIComponent(director) : '')
  );
}

interface Source extends TitleSummary {
  source: string;
  title: string;
  year: string;
}
interface Response {
  sources: Source[];
  unavailable: string[];
}

// Keep the layout stable when BACK restores a release and its scroll offset.
const returning = new WeakMap<
  CatalogItem,
  { data: Response; provider: string }
>();

export class TitleInfoVM extends VM<{
  item?: CatalogItem;
  library?: boolean;
  local?: Source;
}> {
  expanded = false;
  loading = false;
  failed = false;
  data: Response | undefined;
  provider = '';

  constructor(params: ViewModelParams) {
    super(params);
    const item = this.payload?.item || this.globals.detailItem;
    const saved = item && returning.get(item);
    if (item && saved) {
      returning.delete(item);
      this.expanded = true;
      this.provider = saved.provider;
      this.data = saved.data;
    }
    makeObservable(this, {
      expanded: observable,
      loading: observable,
      failed: observable,
      data: observable.ref,
      item: computed,
      query: computed,
      response: computed,
      provider: observable,
      ratings: computed,
      descriptions: computed,
      current: computed,
      choose: action,
      toggle: action.bound,
      load: action.bound,
    });
  }

  protected willUnmount() {
    if (this.payload?.item) return;
    const { detailItem, view } = this.globals;
    if (
      this.expanded &&
      this.data &&
      detailItem &&
      (view === 'files' || view === 'online')
    ) {
      returning.set(detailItem, { data: this.data, provider: this.provider });
    }
  }

  get item() {
    return this.payload?.item || this.globals.detailItem;
  }
  get query() {
    const item = this.item;
    return titleInfoQuery(item, this.payload?.local?.director);
  }
  get response() {
    const local = this.payload?.local;
    if (!local) return this.data;
    return {
      sources: [local, ...(this.data?.sources || [])],
      unavailable: this.data?.unavailable || [],
    };
  }
  get ratings() {
    const ratings = new Map<string, TitleRating & { source: string }>();
    for (const source of this.response?.sources || []) {
      for (const rating of source.ratings) {
        // Several providers mirror IMDb. Show one observation with its origin.
        if (
          !ratings.has(rating.name) ||
          (rating.name === 'IMDb' && source.source === 'Cinemeta')
        ) {
          ratings.set(rating.name, { ...rating, source: source.source });
        }
      }
    }
    return Array.from(ratings.values());
  }
  get descriptions() {
    const sources = (this.response?.sources || []).filter(
      (source) => source.facts.length || source.description,
    );
    const alternatives = sources.filter((source) => source.source !== 'Filmix');
    return alternatives.length ? alternatives : sources;
  }
  get current() {
    return (
      this.descriptions.find((item) => item.source === this.provider) ||
      this.descriptions[0]
    );
  }
  reveal() {
    this.afterRender((root) => {
      const active = document.activeElement;
      if (!this.expanded || !active) return;
      if (root.contains(active)) {
        const panel = active.closest('.title-providers') || root;
        const bottom =
          document.getElementById('main')?.getBoundingClientRect().bottom ||
          window.innerHeight;
        if (root.getBoundingClientRect().bottom > bottom)
          panel.scrollIntoView({ block: 'start' });
      } else if (
        active.closest(
          '.detail-torrents, .download-file-row, .episode-shortcut',
        )
      ) {
        // A late response must leave the release selected by the remote visible.
        active.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  choose(source: string) {
    this.provider = source;
    this.reveal();
  }
  toggle() {
    this.expanded = !this.expanded;
    if (this.expanded && !this.data) this.load();
    else if (this.expanded) this.reveal();
  }
  load() {
    const item = this.item;
    if (!item || this.loading) return;
    if (!this.query) {
      this.reveal();
      return;
    }
    this.loading = true;
    this.failed = false;
    this.globals.api<Response>(
      'title-info?' + this.query,
      null,
      (error, data) => {
        if (
          this.unmountSignal.aborted ||
          (!this.payload?.item && item.id !== this.globals.detailItem?.id)
        )
          return;
        runInAction(() => {
          this.loading = false;
          this.failed = !!error;
          if (!error) this.data = data;
          this.reveal();
        });
      },
    );
  }
}
