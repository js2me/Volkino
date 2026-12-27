import { action, computed, makeObservable, observable } from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../shared/lib/mobx';
import {
  type HistoryFilter,
  key,
  watchState,
} from '../../../app/services/history';
import type { SavedHistory } from '../../../app/services/types';

export const filters = [
  { id: 'all', label: 'Все' },
  { id: 'watching', label: 'В процессе' },
  { id: 'finished', label: 'Просмотрено' },
  { id: 'opened', label: 'Не начато' },
] as const;

export class HistoryVM extends VM {
  filter: HistoryFilter = this.globals.historyReturn?.filter || 'all';
  removed: { item: SavedHistory; index: number } | null = null;
  confirming = false;

  constructor(params: ViewModelParams) {
    super(params);
    makeObservable(this, {
      filter: observable,
      removed: observable.ref,
      confirming: observable,
      counts: computed,
      rows: computed,
      setFilter: action,
      remove: action,
      undo: action.bound,
      confirmClear: action.bound,
      cancelClear: action.bound,
      clear: action.bound,
    });
  }

  protected didMount() {
    this.focusEntry(this.globals.historyReturn?.itemKey);
    this.globals.historyReturn = undefined;
    window.addEventListener('keydown', this.onBack, true);
  }
  protected willUnmount() {
    window.removeEventListener('keydown', this.onBack, true);
  }

  // Android dispatches BACK directly to document, so handle it in capture.
  private onBack = (event: KeyboardEvent) => {
    if (!this.confirming || ![8, 27, 461].includes(event.keyCode)) return;
    event.preventDefault();
    event.stopPropagation();
    this.cancelClear();
  };

  private focus(selector: string) {
    this.afterRender((root) =>
      root.querySelector<HTMLElement>(selector)?.focus(),
    );
  }
  private focusEntry(itemKey?: string) {
    this.afterRender((root) => {
      const index = this.rows.findIndex((item) => key(item) === itemKey);
      (
        root.querySelectorAll<HTMLElement>('.torrent')[Math.max(0, index)] ||
        root.querySelector<HTMLElement>('[aria-pressed="true"]')
      )?.focus();
    });
  }

  get counts() {
    const items = this.globals.history();
    const totals = { all: items.length, watching: 0, finished: 0, opened: 0 };
    for (const item of items) totals[watchState(item)]++;
    return totals;
  }

  get rows() {
    // Keep the undo action in the original row, even at the end of a long list.
    const rows = this.globals.history().slice();
    if (this.removed) rows.splice(this.removed.index, 0, this.removed.item);
    return this.filter === 'all'
      ? rows
      : rows.filter((item) => watchState(item) === this.filter);
  }

  setFilter(filter: HistoryFilter) {
    this.filter = filter;
  }
  open(item: SavedHistory) {
    if (!item.downloadId)
      this.globals.historyReturn = { filter: this.filter, itemKey: key(item) };
    this.globals.resume(
      watchState(item) === 'finished' ? { ...item, position: 0 } : item,
    );
  }
  remove(item: SavedHistory) {
    const items = this.globals.history();
    const index = items.indexOf(item);
    if (index < 0) return;
    this.removed = { item, index };
    this.globals.replaceHistory(items.filter((entry) => entry !== item));
    this.focus('.history-undo');
  }
  undo() {
    if (!this.removed) return;
    const { item, index } = this.removed;
    const items = this.globals.history().slice();
    items.splice(index, 0, item);
    this.removed = null;
    this.globals.replaceHistory(items);
    this.focusEntry(key(item));
  }
  confirmClear() {
    this.confirming = true;
    this.focus('.history-cancel');
  }
  cancelClear() {
    this.confirming = false;
    this.focus('.history-clear');
  }
  clear() {
    if (!this.confirming) return;
    this.confirming = false;
    this.removed = null;
    this.filter = 'all';
    this.globals.replaceHistory([]);
    document.querySelector<HTMLButtonElement>('[data-view="history"]')?.focus();
  }
}
