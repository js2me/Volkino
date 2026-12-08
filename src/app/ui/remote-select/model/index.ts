import { action, makeObservable, observable } from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../../shared/lib/mobx';

export interface RemoteSelectPayload {
  select: HTMLSelectElement;
  close(): void;
  ready(model: RemoteSelectVM): void;
}

export class RemoteSelectVM extends VM<RemoteSelectPayload> {
  readonly options: {
    label: string;
    value: string;
    index: number;
    disabled: boolean;
  }[];
  readonly title: string;
  activeIndex: number;

  constructor(params: ViewModelParams<RemoteSelectPayload>) {
    super(params);
    const select = this.payload.select;
    this.options = Array.from(select.options).map((option, index) => ({
      label: option.text,
      value: option.value,
      index,
      disabled: option.disabled,
    }));
    this.title =
      (select.id &&
        document.querySelector<HTMLLabelElement>(
          'label[for="' + select.id + '"]',
        )?.textContent) ||
      select.getAttribute('aria-label') ||
      'Выберите значение';
    this.activeIndex = select.selectedIndex;
    if (
      !this.options[this.activeIndex] ||
      this.options[this.activeIndex].disabled
    ) {
      this.activeIndex =
        this.options.find((option) => !option.disabled)?.index ?? -1;
    }
    makeObservable(this, {
      activeIndex: observable,
      move: action,
      edge: action,
    });
  }

  protected didMount() {
    this.payload.ready(this);
    this.focusActive();
  }

  private focusActive() {
    this.afterRender((root) => {
      const option = root.querySelector<HTMLButtonElement>(
        '[data-option-index="' + this.activeIndex + '"]',
      );
      option?.focus({ preventScroll: true });
      option?.scrollIntoView({ block: 'nearest' });
    });
  }

  move(direction: number) {
    const enabled = this.options.filter((option) => !option.disabled);
    const current = enabled.findIndex(
      (option) => option.index === this.activeIndex,
    );
    const option =
      enabled[Math.max(0, Math.min(enabled.length - 1, current + direction))];
    if (option) {
      this.activeIndex = option.index;
      this.focusActive();
    }
  }

  edge(last: boolean) {
    const enabled = this.options.filter((option) => !option.disabled);
    const option = enabled[last ? enabled.length - 1 : 0];
    if (option) {
      this.activeIndex = option.index;
      this.focusActive();
    }
  }

  choose(index = this.activeIndex) {
    const choice = this.options[index];
    if (!choice || choice.disabled) return;
    const select = this.payload.select;
    // The underlying list may update while the picker is open.
    const atIndex = select.options[index];
    const option =
      atIndex?.value === choice.value
        ? atIndex
        : Array.from(select.options).find(
            ({ value }) => value === choice.value,
          );
    if (
      !select.disabled &&
      option &&
      !option.disabled &&
      select.selectedIndex !== option.index
    ) {
      select.selectedIndex = option.index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    this.payload.close();
  }
}
