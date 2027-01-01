import { For, Show } from 'solid-js';
import { TorrentRow } from '../torrent-row';
import { TorrentResults } from './index';
import type { TorrentResultsVM } from './model';

export function ResultTabs(props: {
  model: TorrentResultsVM;
  openOnline: () => void;
  beforeSearch?: boolean;
  searchByName?: () => void;
}) {
  const model = props.model;
  function navigate(event: KeyboardEvent) {
    const target = event.target as HTMLElement;
    const row = target.closest('.torrent');
    const tab = target.closest('[role="tab"]');
    if (!tab && !row) return;
    const source =
      event.keyCode === 37 ? 'torrent' : event.keyCode === 39 ? 'filmix' : null;
    if (!source || source === model.activeSource) return;
    event.preventDefault();
    event.stopPropagation();
    model.switchSource(source, !!row);
  }
  return (
    <div class="result-tabs" on:keydown={navigate}>
      <div class="result-sources">
        <div role="tablist" aria-label="Источники просмотра">
          <For each={['torrent', 'filmix'] as const}>
            {(source) => (
              <button
                class="btn"
                role="tab"
                disabled={props.beforeSearch}
                id={source + '-tab'}
                aria-selected={
                  !props.beforeSearch && model.activeSource === source
                }
                aria-controls={
                  source === 'torrent' ? 'search-results' : 'filmix-results'
                }
                onClick={() => model.switchSource(source)}
              >
                {source === 'torrent' ? 'Торренты' : 'Filmix'}
                <Show when={!props.beforeSearch}>
                  {' '}
                  (
                  {source === 'torrent'
                    ? model.results.length
                    : model.tabs?.filmix.length || 0}
                  )
                </Show>
              </button>
            )}
          </For>
        </div>
        <button
          id="open-online"
          class="btn"
          type="button"
          onClick={() => props.openOnline()}
        >
          Ещё источники
        </button>
      </div>
      <Show when={!props.beforeSearch}>
        <Show
          when={model.activeSource === 'torrent'}
          fallback={
            <div
              id="filmix-results"
              role="tabpanel"
              aria-labelledby="filmix-tab"
              aria-busy={model.tabs?.loading}
            >
              <Show when={model.tabs?.loading}>
                <p class="muted" role="status">
                  Ищем в Filmix…
                </p>
              </Show>
              <Show when={model.tabs?.error}>
                <div class="release-status">
                  <p class="error-text" role="status">
                    Filmix недоступен. {model.tabs?.error}
                  </p>
                  <button class="btn" onClick={model.retryFilmix}>
                    Повторить
                  </button>
                </div>
              </Show>
              <Show
                when={
                  !model.tabs?.loading &&
                  !model.tabs?.error &&
                  !model.tabs?.filmix.length
                }
              >
                <p class="muted" role="status">
                  В Filmix ничего не найдено.
                </p>
              </Show>
              <For each={model.tabs?.filmix}>
                {(item, index) => (
                  <TorrentRow
                    number={index() + 1}
                    title={item.title}
                    meta={[
                      { text: item.year || '' },
                      { text: item.originalTitle || '' },
                    ]}
                    onOpen={() => model.openFilmix(item, index())}
                  />
                )}
              </For>
            </div>
          }
        >
          <div
            id="search-results"
            role="tabpanel"
            aria-labelledby="torrent-tab"
            aria-busy={model.pending}
          >
            <Show
              when={model.results.length}
              fallback={
                <div class="release-status">
                  <p role="status" class={model.error ? 'error-text' : 'muted'}>
                    {model.status}
                  </p>
                  <Show when={!model.pending}>
                    <button class="btn" onClick={model.refresh}>
                      Повторить поиск
                    </button>
                    <Show when={props.searchByName}>
                      <button class="btn" onClick={props.searchByName}>
                        Искать по названию
                      </button>
                    </Show>
                  </Show>
                </div>
              }
            >
              <TorrentResults model={model} />
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  );
}
