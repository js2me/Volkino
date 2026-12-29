import { createMemo, For, Show } from 'solid-js';
import type { CatalogItem } from '../../../globals/catalog';

// Providers return a mix of structured fields and a summary separated by dots.
function summary(item: CatalogItem) {
  const labels = new Set<string>();
  if (item.year) labels.add(item.year);
  const ratings = new Map<string, string>();
  for (const part of (item.metadata || '').split('·')) {
    let label = part.trim();
    if (label.startsWith(item.title + ' '))
      label = label.slice(item.title.length).trim();
    if (!label || label === item.title) continue;
    const rating = label.match(/^(TMDB|IMDb|Кинопоиск|★)\s*([\d.,]+)$/);
    if (rating) ratings.set(rating[1], rating[2]);
    else labels.add(label);
  }
  if (!ratings.size && item.rating) ratings.set('★', item.rating);
  return {
    labels: Array.from(labels).join(' · '),
    ratings: Array.from(ratings),
  };
}

export function MovieMetadata(props: { item: CatalogItem }) {
  const data = createMemo(() => summary(props.item));
  return (
    <div class="movie-metadata">
      <Show when={data().labels}>
        <span>{data().labels}</span>
      </Show>
      <For each={data().ratings}>
        {([name, value]) => (
          <span class="movie-rating">
            <span class="rating-brand" data-rating={name}>
              {name}
            </span>
            <strong>{value}</strong>
          </span>
        )}
      </For>
    </div>
  );
}
