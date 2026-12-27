import { Show } from 'solid-js';

export function BookmarkIcon(props: { filled?: boolean; class?: string }) {
  return (
    <svg
      class={props.class}
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill={props.filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

export function WatchlistButton(props: {
  saved: boolean;
  toggle: () => void;
  compactTitle?: string;
  onFocus?: () => void;
}) {
  const label = () => (props.saved ? 'Убрать из списка' : 'Смотреть позже');
  return (
    <button
      class={
        props.compactTitle ? 'watchlist-button compact' : 'btn watchlist-button'
      }
      aria-pressed={props.saved}
      aria-label={
        props.compactTitle ? label() + ' · ' + props.compactTitle : label()
      }
      title={label()}
      onFocus={props.onFocus}
      onClick={props.toggle}
    >
      <BookmarkIcon filled={props.saved} />
      <Show when={!props.compactTitle}>{label()}</Show>
    </button>
  );
}
