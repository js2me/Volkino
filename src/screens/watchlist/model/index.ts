import type { CatalogItem } from '../../../globals/catalog';
import { VM } from '../../../shared/lib/mobx';

export class WatchlistVM extends VM {
  readonly list = this.globals.watchlist;

  protected didMount() {
    this.afterRender((root) => {
      if (this.globals.restoreShuffleFocus()) return;
      const cards = Array.from(
        root.querySelectorAll<HTMLButtonElement>('.poster-card'),
      );
      // If the viewer removed this title from its detail page, keep the
      // neighbouring card within reach of the remote.
      const target =
        cards.find((card) => card.dataset.catalogId === this.list.selectedId) ||
        cards[Math.min(this.list.selectedIndex, cards.length - 1)] ||
        root.querySelector<HTMLButtonElement>('button');
      const main = document.getElementById('main');
      if (main) main.scrollTop = this.list.scroll;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  open(item: CatalogItem, index: number) {
    this.list.selectedId = item.id;
    this.list.selectedIndex = index;
    this.list.scroll = document.getElementById('main')?.scrollTop || 0;
    this.globals.openItem(item, 'watchlist');
  }
}
