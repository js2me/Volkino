import { createSignal, onCleanup } from 'solid-js';

export function createNewYearTheme() {
  const [active, setActive] = createSignal(false);
  let timer: number;

  function refresh() {
    const now = new Date();
    const month = now.getMonth();
    setActive(month === 0 || (month === 11 && now.getDate() >= 10));

    // Use the next local midnight even on days with a clock change.
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, midnight.getTime() - now.getTime());
  }

  refresh();
  document.addEventListener('visibilitychange', refresh);
  onCleanup(() => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
  });
  return active;
}
