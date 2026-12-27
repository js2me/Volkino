import { Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { ShuffleButton } from '../../../app/ui/shuffle-button';
import { WatchlistButton } from '../../../app/ui/watchlist-button';
import { withViewModel } from 'mobx-view-model-solid';
import { DetailsVM } from '../model';
import { TorrentResults } from '../../../app/ui/torrent-results';
import { TitleInfo } from '../../../app/ui/title-info';
export const Details = withViewModel(DetailsVM, ({ model }) => {
  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
    >
      <div id="detail-summary">
        <Show when={model.globals.otherTitles.length}>
          <Portal mount={document.getElementById('screen-header-tools')!}>
            <ShuffleButton
              again
              onPick={() =>
                model.globals.pickTitle(
                  model.globals.detailOrigin,
                  model.globals.otherTitles,
                )
              }
            />
          </Portal>
        </Show>
        <Show when={model.item}>
          {(item) => (
            <>
              <Show when={item().poster}>
                <div class="movie-backdrop" aria-hidden="true">
                  <img
                    alt=""
                    src={item().poster}
                    onError={(event) => {
                      event.currentTarget.parentElement!.style.display = 'none';
                    }}
                  />
                </div>
              </Show>
              <div class="movie-details">
                <div class="poster-art">
                  <span class="poster-fallback">
                    {item().title.slice(0, 1)}
                  </span>
                  <Show when={item().poster}>
                    <img
                      alt=""
                      src={item().poster}
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                      }}
                    />
                  </Show>
                </div>
                <div class="movie-detail-body">
                  <div class="eyebrow">
                    {item().type === 'tv' ? 'СЕРИАЛ' : 'ФИЛЬМ'}
                  </div>
                  <h2 class="movie-name">{item().title}</h2>
                  <p class="movie-metadata">
                    {(item().metadata || '').replace(item().title, '').trim()}
                  </p>
                  <p class="movie-description">
                    {model.loading
                      ? 'Загружаем описание…'
                      : item().description || 'Описание пока недоступно.'}
                  </p>
                  <div class="detail-actions">
                    <button class="btn primary" onClick={model.filmix}>
                      Смотреть через Filmix
                    </button>
                    <WatchlistButton
                      saved={model.globals.watchlist.ids.has(item().id)}
                      toggle={() => model.globals.toggleWatchlist(item())}
                    />
                    <button
                      id="open-online"
                      class="btn"
                      onClick={() =>
                        model.globals.openOnline(
                          item().title,
                          item().originalTitle || item().searchTitle,
                        )
                      }
                    >
                      Ещё источники
                    </button>
                    <button class="btn" onClick={model.back}>
                      {model.globals.detailOrigin === 'catalog'
                        ? 'В каталог'
                        : model.globals.detailOrigin === 'watchlist'
                          ? 'К списку'
                          : 'На главную'}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </Show>
      </div>
      <Show when={model.item}>
        <TitleInfo />
      </Show>
      <section class="detail-torrents">
        <Show when={!model.results.length}>
          <h2>Раздачи</h2>
        </Show>
        <Show
          when={
            model.item?.provider === 'filmix' &&
            !model.status &&
            !model.results.length
          }
        >
          <button class="btn" onClick={model.runSearch}>
            Найти раздачи
          </button>
        </Show>
        <div id="search-results">
          <Show
            when={
              !model.results.length &&
              (model.item?.provider !== 'filmix' || model.status)
            }
          >
            <p class={model.error ? 'error-text' : 'muted'}>
              {model.status || 'Ничего не найдено. Попробуйте другое название.'}
            </p>
            <Show when={model.error}>
              <button class="btn" onClick={model.runSearch}>
                Повторить поиск
              </button>
            </Show>
          </Show>
          <Show when={model.results.length}>
            <TorrentResults model={model} />
          </Show>
        </div>
      </section>
    </div>
  );
});
