import { createSignal, For, Index, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { PosterCard } from '../../../app/ui/poster-card';
import { ShuffleButton } from '../../../app/ui/shuffle-button';
import { useViewModel, withViewModel } from 'mobx-view-model-solid';
import { CatalogVM } from '../model';
import { InfiniteScroll } from '../../../app/ui/infinite-scroll';
import { Field } from '../../../app/ui/field';

export const Catalog = withViewModel(CatalogVM, () => {
  const model = useViewModel<CatalogVM>();
  const [filtersOpen, setFiltersOpen] = createSignal(false);
  const main = () => document.getElementById('main')!;

  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
    >
      <button
        id="catalog-filter-toggle"
        class="btn"
        aria-expanded={filtersOpen()}
        aria-controls="catalog-filter-panel"
        onClick={() => setFiltersOpen(!filtersOpen())}
      >
        {filtersOpen() ? 'Скрыть фильтры' : 'Фильтры'}
      </button>
      <div id="catalog-filter-panel" classList={{ expanded: filtersOpen() }}>
        <div class="catalog-source-bar">
          <label class="catalog-source-label" for="catalog-provider">
            Источник
          </label>
          <select
            id="catalog-provider"
            class="input"
            aria-label="Источник каталога"
            value={model.catalog.provider}
            disabled={!model.catalog.sources.length}
            onChange={(event) =>
              model.catalog.selectSource(event.currentTarget.value)
            }
          >
            <For each={model.catalog.sources}>
              {(source) => <option value={source.id}>{source.name}</option>}
            </For>
          </select>
          <p class="catalog-source-note muted">{model.catalog.note}</p>
        </div>
        <form
          class="catalog-filters"
          onSubmit={(event) => {
            event.preventDefault();
            setFiltersOpen(false);
            model.catalog.apply();
          }}
        >
          <Index each={model.catalog.filters}>
            {(filter) => (
              <Field
                id={'catalog-' + filter().key.replace('minRating', 'rating')}
                label={filter().label}
              >
                <select
                  id={'catalog-' + filter().key.replace('minRating', 'rating')}
                  class="input"
                  value={filter().value}
                  disabled={filter().disabled}
                  onChange={(event) =>
                    model.catalog.setFilter(
                      filter().key,
                      event.currentTarget.value,
                    )
                  }
                >
                  <For each={filter().options}>
                    {(option) => (
                      <option
                        value={option.id}
                        selected={filter().value === option.id}
                      >
                        {option.name}
                      </option>
                    )}
                  </For>
                </select>
              </Field>
            )}
          </Index>
          <button
            id="catalog-apply"
            type="submit"
            class="btn primary"
            disabled={!model.catalog.sources.length}
          >
            Показать
          </button>
        </form>
        <p class="muted catalog-filter-hint">
          Стрелки — переход между полями · OK — выбрать значение. Нажмите
          «Показать», чтобы применить фильтры.
        </p>
      </div>
      <div
        id="catalog-results"
        aria-busy={model.catalog.loading || model.catalog.loadingMore}
      >
        <Show when={model.catalog.loading}>
          <p class="muted">Загружаем каталог…</p>
        </Show>
        <Show when={model.catalog.error}>
          <p class="error-text">{model.catalog.error}</p>
          <button class="btn" onClick={() => model.catalog.retry()}>
            Повторить
          </button>
        </Show>
        <Show when={model.catalog.ready}>
          <>
            <Show when={model.catalog.items.length}>
              <Portal mount={document.getElementById('screen-header-tools')!}>
                <ShuffleButton onPick={() => model.catalog.pickTitle()} />
              </Portal>
            </Show>
            <div class="catalog-summary">{model.catalog.summary}</div>
            <Show when={!model.catalog.items.length}>
              <p class="muted">
                По этим фильтрам ничего не найдено. Попробуйте другой год, жанр
                или уменьшите рейтинг.
              </p>
            </Show>
            <div class="catalog-grid">
              <For each={model.catalog.items}>
                {(item, index) => (
                  <PosterCard
                    item={item}
                    saved={model.catalog.isSaved(item.id)}
                    onFocus={() => {
                      if (
                        index() >= model.catalog.items.length - 3 &&
                        !model.catalog.moreError
                      )
                        model.catalog.loadMore();
                    }}
                    onOpen={() => model.catalog.open(item, main().scrollTop)}
                  />
                )}
              </For>
            </div>
            <InfiniteScroll
              root={main}
              count={model.catalog.items.length}
              hasMore={model.catalog.hasMore}
              loading={model.catalog.loadingMore}
              error={model.catalog.moreError}
              onMore={() => model.catalog.loadMore()}
            />
          </>
        </Show>
      </div>
    </div>
  );
});
