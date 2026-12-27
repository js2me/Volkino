import { For, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { withViewModel } from 'mobx-view-model-solid';
import {
  providers,
  providerNames,
  isLibrary,
  type OnlineProvider,
} from '../../../app/services/online';
import { LibraryForm } from '../../../app/ui/library-settings';
import { OnlineVM } from '../model';
import './style.css';

const hints = {
  culture: 'Отечественное кино и сериалы',
  archive: 'Классика и мультфильмы',
  anilibria: 'Аниме на русском',
  jellyfin: 'Домашняя медиатека',
  emby: 'Домашняя медиатека',
};
const previewLimit = 3;

function Results(props: { model: OnlineVM; provider: OnlineProvider }) {
  const { model, provider } = props;
  const name = providerNames[provider];
  return (
    <section class="online-section" aria-label={name} data-provider={provider}>
      <h2>
        {name} <span>{hints[provider]}</span>
      </h2>
      <Show
        when={model.connected(provider)}
        fallback={
          isLibrary(provider) && (
            <LibraryForm globals={model.globals} provider={provider} />
          )
        }
      >
        <Show when={model.term(provider) !== model.query}>
          <p class="muted">
            Поиск по оригинальному названию «{model.term(provider)}»
          </p>
        </Show>
        <Show
          when={model.pages[provider]}
          fallback={
            <p class="muted" role="status">
              Загружаем видео…
            </p>
          }
        >
          {(page) => (
            <>
              <Show when={page().error}>
                <p class="error-text" role="status">
                  {page().error}
                </p>
                <button class="btn" onClick={() => model.retry(provider)}>
                  Повторить · {name}
                </button>
              </Show>
              <Show when={!page().error && !page().results.length}>
                <p class="muted">
                  {page().hint ||
                    (model.query
                      ? 'По этому названию ничего не найдено.'
                      : 'Нет доступных видео.')}
                </p>
              </Show>
              <For
                each={
                  model.filter === 'all'
                    ? page().results.slice(0, previewLimit)
                    : page().results
                }
              >
                {(item) => (
                  <button
                    class="torrent online-result"
                    data-provider={provider}
                    data-id={item.id}
                    onClick={() => model.open(provider, item)}
                  >
                    <span class="torrent-body">
                      <span class="torrent-title">{item.title}</span>
                      <span class="torrent-meta">
                        <span>{name}</span>
                        <Show when={item.type}>
                          <span>{item.type === 'tv' ? 'Сериал' : 'Фильм'}</span>
                        </Show>
                        <Show when={item.year}>
                          <span>{item.year}</span>
                        </Show>
                      </span>
                      <Show when={item.description}>
                        <span class="online-description">
                          {item.description}
                        </span>
                      </Show>
                    </span>
                    <span class="torrent-arrow" aria-hidden="true">
                      →
                    </span>
                  </button>
                )}
              </For>
              <Show
                when={
                  model.filter === 'all' && page().results.length > previewLimit
                }
              >
                <button
                  class="btn online-more"
                  onClick={() => model.choose(provider, true)}
                >
                  Все результаты · {name} ({page().results.length})
                </button>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </section>
  );
}

export const Online = withViewModel(OnlineVM, ({ model }) => {
  let input!: HTMLInputElement;
  return (
    <div
      class="online-screen"
      ref={(element) => {
        model.root = element;
      }}
    >
      <Portal mount={document.getElementById('screen-header-tools')!}>
        <button class="btn mobile-back" onClick={model.globals.leaveOnline}>
          ← Назад
        </button>
      </Portal>
      <form
        class="search-form"
        onSubmit={(event) => {
          event.preventDefault();
          input.value = input.value.trim();
          model.submit(input.value);
        }}
      >
        <input
          ref={input}
          id="online-query"
          class="input"
          maxLength={160}
          autocomplete="off"
          value={model.query}
          aria-label="Название для онлайн-просмотра"
          placeholder="Фильм или сериал"
        />
        <button class="btn primary" type="submit">
          Найти →
        </button>
        <button
          class="btn"
          type="button"
          onClick={() => {
            input.value = '';
            model.submit('');
          }}
        >
          Подборки
        </button>
      </form>
      <div class="online-tabs" role="group" aria-label="Источники просмотра">
        <For each={['all', ...providers] as const}>
          {(provider) => (
            <button
              id={'online-tab-' + provider}
              class="btn"
              aria-pressed={model.filter === provider}
              onClick={() => model.choose(provider)}
            >
              {provider === 'all' ? 'Все' : providerNames[provider]}
              <Show when={provider !== 'all' && !model.connected(provider)}>
                <span aria-hidden="true"> ＋</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <For each={model.visibleProviders}>
        {(provider) => <Results model={model} provider={provider} />}
      </For>
    </div>
  );
});
