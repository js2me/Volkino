import { For, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { withViewModel } from 'mobx-view-model-solid';
import { PosterCard } from '../../../app/ui/poster-card';
import { ShuffleButton } from '../../../app/ui/shuffle-button';
import { ScreenMessage } from '../../../app/ui/screen-message';
import type { WatchlistSort } from '../../../globals/watchlist';
import { WatchlistVM } from '../model';

const filters = [
  { id: 'all', label: 'Все' },
  { id: 'movie', label: 'Фильмы' },
  { id: 'tv', label: 'Сериалы' },
] as const;

export const Watchlist = withViewModel(WatchlistVM, ({ model }) => {
  const list = model.list;
  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
      class="watchlist-screen"
    >
      <Show
        when={list.items.length}
        fallback={
          <ScreenMessage
            title="Список пока пуст"
            text="Нажмите «Смотреть позже» на странице фильма или сериала. Список сохранится на этом устройстве."
          >
            <button
              class="btn primary"
              onClick={() => model.globals.navigate('catalog')}
            >
              Открыть каталог
            </button>
          </ScreenMessage>
        }
      >
        <Show when={list.visible.length > 1}>
          <Portal mount={document.getElementById('screen-header-tools')!}>
            <ShuffleButton
              onPick={() => model.globals.pickTitle('watchlist', list.visible)}
            />
          </Portal>
        </Show>
        <div class="watchlist-tools">
          <div class="watchlist-filters" role="group" aria-label="Тип видео">
            <For each={filters}>
              {(filter) => (
                <button
                  class="btn"
                  aria-pressed={list.filter === filter.id}
                  onClick={() => list.setFilter(filter.id)}
                >
                  {filter.label}
                  <span>
                    {filter.id === 'all'
                      ? list.items.length
                      : list.items.filter((item) => item.type === filter.id)
                          .length}
                  </span>
                </button>
              )}
            </For>
          </div>
          <select
            id="watchlist-sort"
            class="input sort"
            aria-label="Сортировка списка"
            value={list.sort}
            onChange={(event) =>
              list.setSort(event.currentTarget.value as WatchlistSort)
            }
          >
            <option value="added">Недавно добавленные</option>
            <option value="title">По названию</option>
            <option value="year">По году выхода</option>
          </select>
        </div>
        <Show when={!list.visible.length}>
          <p class="muted">
            {list.filter === 'movie'
              ? 'Сохранённых фильмов пока нет.'
              : 'Сохранённых сериалов пока нет.'}
          </p>
        </Show>
        <div class="catalog-grid">
          <For each={list.visible}>
            {(item, index) => (
              <PosterCard
                item={item}
                onOpen={() => model.open(item, index())}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
});
