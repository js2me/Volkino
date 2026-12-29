import { For, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { useViewModel, withViewModel } from 'mobx-view-model-solid';
import { HomeVM } from '../model';
import { progress } from '../../../app/services/history';
import { PosterImage } from '../../../app/ui/poster-image';
import { continueLabels } from './labels';
import { PosterCard } from '../../../app/ui/poster-card';
import { ShuffleButton } from '../../../app/ui/shuffle-button';
import { ScreenMessage } from '../../../app/ui/screen-message';

export const Home = withViewModel(HomeVM, () => {
  const model = useViewModel<HomeVM>();
  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
      class="home-screen"
    >
      <Show when={model.continueWatching.length}>
        <section class="home-section home-continue">
          <h2>Продолжить просмотр</h2>
          <div class="continue-row">
            <For each={model.continueWatching}>
              {(item) => {
                const { title, episode } = continueLabels(item);
                return (
                  <button
                    class="continue-card"
                    onClick={() => model.globals.resume(item)}
                  >
                    <Show when={item.poster}>
                      <span class="poster-art" aria-hidden="true">
                        <span class="poster-fallback">{title.slice(0, 1)}</span>
                        <PosterImage src={item.poster} lazy />
                      </span>
                    </Show>
                    <span class="continue-body">
                      <strong class="continue-name">{title}</strong>
                      <Show when={episode}>
                        <span class="continue-episode">{episode}</span>
                      </Show>
                      <span class="continue-action">
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 16 16"
                          aria-hidden="true"
                        >
                          <path d="M3 1L15 8L3 15Z" fill="currentColor" />
                        </svg>
                        {item.isNext
                          ? 'Следующая серия'
                          : model.globals.time(item.position) +
                            (item.duration > 0
                              ? ' / ' + model.globals.time(item.duration)
                              : '')}
                      </span>
                      <Show when={!item.isNext && item.duration > 0}>
                        <span class="continue-track">
                          <span style={{ width: progress(item) + '%' }} />
                        </span>
                      </Show>
                    </span>
                  </button>
                );
              }}
            </For>
          </div>
        </section>
      </Show>
      <Show when={model.loading}>
        <ScreenMessage
          title="Подбираем, что посмотреть…"
          text="Загружаем постеры, популярное и новые фильмы и сериалы."
          busy
        />
      </Show>
      <Show when={model.error}>
        <ScreenMessage title="Подборки временно недоступны" text={model.error}>
          <button class="btn primary" onClick={() => model.load()}>
            Повторить
          </button>
          <button class="btn" onClick={() => model.globals.search()}>
            Перейти к поиску
          </button>
        </ScreenMessage>
      </Show>
      <Show when={model.data}>
        {(data) => (
          <>
            <Portal mount={document.getElementById('screen-header-tools')!}>
              <Show
                when={data().sections.some((section) => section.items.length)}
              >
                <ShuffleButton onPick={() => model.pickTitle()} />
              </Show>
              <button
                class="btn home-intro"
                aria-label="Поиск по названию"
                onClick={() => model.globals.search()}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  aria-hidden="true"
                >
                  <circle cx="10" cy="10" r="6.5" />
                  <path d="m15 15 6 6" />
                </svg>
                Поиск<span class="home-search-label"> по названию</span>
              </button>
            </Portal>
            <For each={data().sections}>
              {(section, index) => (
                <section
                  class="home-section"
                  classList={{ 'first-collection': index() === 0 }}
                  data-media-type={section.items[0]?.type}
                >
                  <div class="catalog-section-head">
                    <h2>{section.title}</h2>
                  </div>
                  <div class="poster-row">
                    <For each={section.items.slice(0, 18)}>
                      {(item) => (
                        <PosterCard
                          item={item}
                          saved={model.globals.watchlist.ids.has(item.id)}
                          onOpen={() => model.globals.openItem(item, 'home')}
                        />
                      )}
                    </For>
                  </div>
                </section>
              )}
            </For>
            <p class="catalog-source">
              Каталог: {data().source || 'VilkaDB'} · подборки обновляются
              каждые 3 часа
              {data().stale
                ? ' · показана сохранённая подборка'
                : data().partial
                  ? ' · часть подборок временно недоступна'
                  : ''}
            </p>
          </>
        )}
      </Show>
    </div>
  );
});
