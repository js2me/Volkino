import { onCleanup, Show } from 'solid-js';
import { posterSource } from '../../../shared/lib/poster';

function recoverPoster(image: HTMLImageElement, src: string) {
  let timer: number | undefined;
  let failedAt = 0;
  let failures = 0;

  function stopWaiting() {
    window.clearTimeout(timer);
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', resume);
  }

  function retry() {
    if (document.hidden || navigator.onLine === false) return;
    stopWaiting();
    // Bypass a broken browser copy and ask the helper for an alternate source.
    image.src = src + (src.includes('?') ? '&' : '?') + 'retry=1';
  }

  function schedule(delay: number) {
    window.clearTimeout(timer);
    if (document.hidden || navigator.onLine === false) return;
    // Let the helper's short failure cache expire, then stagger the row.
    const wait = Math.max(0, failedAt + delay - Date.now());
    timer = window.setTimeout(retry, wait + Math.random() * 1800);
  }

  function resume() {
    schedule(3300);
  }

  image.onerror = () => {
    image.style.visibility = 'hidden';
    failedAt = Date.now();
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    // After two retries, wait for a network or foreground event.
    if (++failures === 1) resume();
    else if (failures === 2) schedule(11000);
  };
  image.onload = () => {
    stopWaiting();
    image.style.visibility = '';
  };
  onCleanup(() => {
    stopWaiting();
    image.onload = image.onerror = null;
  });
}

export function PosterImage(props: {
  src?: string;
  alt?: string;
  lazy?: boolean;
}) {
  return (
    <Show when={posterSource(props.src)} keyed>
      {(src) => (
        <img
          ref={(image) => recoverPoster(image, src)}
          alt={props.alt || ''}
          loading={props.lazy ? 'lazy' : 'eager'}
          src={src}
        />
      )}
    </Show>
  );
}
