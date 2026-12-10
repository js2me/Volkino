import { For, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { useViewModel, withViewModel } from 'mobx-view-model-solid';
import { HomeVM } from '../model';
import { PosterCard } from '../../../app/ui/poster-card';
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
              <button
                class="btn home-intro"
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
                Поиск по названию
              </button>
            </Portal>
            <Show when={model.globals.history().length}>
              <section class="home-section home-continue">
                <h2>Продолжить просмотр</h2>
                <div class="continue-row">
                  <For each={model.globals.history().slice(0, 8)}>
                    {(item) => (
                      <button
                        class="continue-card"
                        onClick={() => model.globals.resume(item)}
                      >
                        <span class="continue-name">{item.title}</span>
                        <span class="muted">
                          {item.position > 0
                            ? model.globals.time(item.position) +
                              ' / ' +
                              model.globals.time(item.duration)
                            : 'Открыто · начать просмотр'}
                        </span>
                        <span class="continue-track">
                          <span
                            style={{
                              width:
                                (item.duration
                                  ? Math.min(
                                      100,
                                      (100 * item.position) / item.duration,
                                    )
                                  : 0) + '%',
                            }}
                          />
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </section>
            </Show>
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
