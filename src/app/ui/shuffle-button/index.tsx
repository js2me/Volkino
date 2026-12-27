export function ShuffleButton(props: { onPick: () => void; again?: boolean }) {
  return (
    <button id="pick-title" class="btn" onClick={props.onPick}>
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M3 6h2c6 0 7 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3.5-1.5 5-3.5m4-5C15.5 7.5 17 6 19 6h2m-3-3 3 3-3 3" />
      </svg>
      {props.again ? 'Другой вариант' : 'Случайный выбор'}
    </button>
  );
}
