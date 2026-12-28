import { onCleanup, onMount } from 'solid-js';
import type { Globals } from '../../../globals';

const controls = 'button, select, article[tabindex]';

export function focusComment(target?: HTMLElement, backwards = false) {
  if (!target) return;
  target.focus({ preventScroll: true });
  const list = target.closest('.comments-list');
  const tall = list && target.offsetHeight > list.clientHeight;
  target.scrollIntoView({
    block: tall ? (backwards ? 'end' : 'start') : 'nearest',
  });
}

// Android sends keys directly to document. Capture them before the normal
// screen navigation, except when the shared season/episode picker is open.
export function bindNavigation(
  root: HTMLElement,
  globals: Globals,
  close: () => void,
) {
  function handle(event: KeyboardEvent) {
    const code = event.keyCode;
    if (
      globals.navigation?.isOpen ||
      ![8, 9, 27, 37, 38, 39, 40, 461].includes(code)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if ([8, 27, 461].includes(code)) return close();
    const active = document.activeElement as HTMLElement;
    const all = Array.from(root.querySelectorAll<HTMLElement>(controls));
    if (code === 9) {
      const next =
        (all.indexOf(active) + (event.shiftKey ? -1 : 1) + all.length) %
        all.length;
      return focusComment(all[next], event.shiftKey);
    }
    const row = active.closest('.comments-controls');
    const peers = row
      ? Array.from(row.querySelectorAll<HTMLElement>(controls))
      : [active];
    if (code === 37 || code === 39)
      return focusComment(
        peers[peers.indexOf(active) + (code === 37 ? -1 : 1)],
      );

    const down = code === 40;
    const list = active.closest<HTMLElement>('.comments-list');
    if (list) {
      // Let the reader finish a long expanded comment before moving on.
      const bounds = list.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      const distance = down
        ? item.bottom - bounds.bottom
        : bounds.top - item.top;
      if (distance > 1) {
        const before = list.scrollTop;
        list.scrollTop +=
          (down ? 1 : -1) * Math.min(distance, list.clientHeight * 0.8);
        if (before !== list.scrollTop) return;
      }
    }
    const edge = down ? peers[peers.length - 1] : peers[0];
    const next = all[all.indexOf(edge) + (down ? 1 : -1)];
    focusComment(
      next
        ?.closest('.comments-tabs')
        ?.querySelector<HTMLElement>('[aria-selected="true"]') || next,
      !down,
    );
  }

  onMount(() => {
    root.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    window.addEventListener('keydown', handle, true);
  });
  onCleanup(() => window.removeEventListener('keydown', handle, true));
}
