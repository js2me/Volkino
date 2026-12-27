import { For, Show } from 'solid-js';
import { useViewModel, withViewModel } from 'mobx-view-model-solid';
import { SearchVM } from '../model';
import { ScreenMessage } from '../../../app/ui/screen-message';
import { TorrentResults } from '../../../app/ui/torrent-results';
import './style.css';

function RecentQueries(props: { model: SearchVM }) {
  const model = props.model;
  return (
    <section class="search-history" aria-label="История поиска">
      <Show when={model.history.items.length}>
        <h2>Недавние запросы</h2>
        <div class="recent-queries">
          <For each={model.history.items}>
            {(item, index) => {
              const source =
                item.source === 'filmix'
                  ? 'Filmix'
                  : item.source === 'online'
                    ? 'Онлайн'
                    : 'Раздачи';
              return (
                <div class="recent-item">
                  <button
                    class="recent-query"
                    onClick={() => model.repeat(item)}
                  >
                    <span>{item.query}</span>
                    <span class="recent-source">{source}</span>
                  </button>
                  <button
                    class="recent-remove"
                    aria-label={
                      'Удалить запрос «' + item.query + '» · ' + source
                    }
                    onClick={() => model.removeRecent(index())}
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        d="M5 5l14 14M5 19 19 5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
      <div class="recent-actions">
        <button
          class="btn recent-toggle"
          aria-pressed={model.history.enabled}
          onClick={() => model.toggleHistory()}
        >
          <span aria-hidden="true" />
          Запоминать запросы
        </button>
        <Show when={model.history.items.length}>
          <button class="btn" onClick={() => model.removeRecent()}>
            Очистить запросы
          </button>
        </Show>
      </div>
    </section>
  );
}

export const Search = withViewModel(SearchVM, () => {
  const model = useViewModel<SearchVM>();
  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
      class="search-screen"
    >
      <div
        onFocusOut={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            model.dismissSuggestions();
        }}
        onKeyDown={(event) => {
          if (!model.suggestions.length) return;
          const input =
            event.currentTarget.querySelector<HTMLInputElement>('#query');
          if (event.keyCode === 40 && event.target === input) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget
              .querySelector<HTMLButtonElement>('.search-suggestions button')
              ?.focus();
          } else if (event.keyCode === 27 || event.keyCode === 461) {
            event.preventDefault();
            event.stopPropagation();
            input?.focus();
            model.dismissSuggestions();
          }
        }}
      >
        <form
          class="search-form"
          onSubmit={(event) => {
            event.preventDefault();
            model.search();
          }}
        >
          <input
            id="query"
            class="input"
            placeholder="Название фильма или сериала"
            value={model.query}
            maxLength={160}
            autocomplete="off"
            aria-label="Название фильма или сериала"
            onInput={(event) => model.setQuery(event.currentTarget.value)}
          />
          <button class="btn primary" type="submit">
            Найти →
          </button>
          <button class="btn" type="button" onClick={() => model.filmix()}>
            Filmix
          </button>
          <button
            id="open-online"
            class="btn"
            type="button"
            onClick={() => model.online()}
          >
            Ещё источники
          </button>
        </form>
        <Show when={model.suggestions.length}>
          <div
            class="search-suggestions"
            role="group"
            aria-label="Подсказки поиска"
          >
            <For each={model.suggestions}>
              {(title) => (
                <button
                  class="btn"
                  type="button"
                  onClick={() => model.search(title)}
                >
                  {title}
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
      <Show when={!model.searched || !model.query.trim()}>
        <RecentQueries model={model} />
      </Show>
      <div id="search-results" aria-busy={model.loading}>
        <Show when={!model.searched}>
          <ScreenMessage
            title="Поиск раздач"
            text="Введите название или откройте «Ещё источники» для просмотра без TorrServer."
          >
            <button class="btn" onClick={() => model.search('Big Buck Bunny')}>
              Попробовать Big Buck Bunny
            </button>
          </ScreenMessage>
        </Show>
        <Show when={model.searched && !model.results.length}>
          <p class={model.error ? 'error-text' : 'muted'}>{model.status}</p>
          <Show when={model.error}>
            <button class="btn" onClick={() => model.search()}>
              Повторить поиск
            </button>
          </Show>
        </Show>
        <Show when={model.results.length}>
          <TorrentResults model={model} />
        </Show>
      </div>
    </div>
  );
});
