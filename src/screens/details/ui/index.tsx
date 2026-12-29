import { Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { PosterImage } from '../../../app/ui/poster-image';
import { ShuffleButton } from '../../../app/ui/shuffle-button';
import { WatchlistButton } from '../../../app/ui/watchlist-button';
import { withViewModel } from 'mobx-view-model-solid';
import { DetailsVM } from '../model';
import { TorrentResults } from '../../../app/ui/torrent-results';
import { MovieMetadata } from './metadata';
import { TitleComments } from '../../../app/ui/title-comments';
import { titleInfoQuery } from '../../../app/ui/title-info/model';
import { TitleInfo } from '../../../app/ui/title-info';
import './style.css';

export const Details = withViewModel(DetailsVM, ({ model }) => {
  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
    >
      <div id="detail-summary">
        <Portal mount={document.getElementById('screen-header-tools')!}>
          <Show when={model.globals.otherTitles.length}>
            <ShuffleButton
              again
              onPick={() =>
                model.globals.pickTitle(
                  model.globals.detailOrigin,
                  model.globals.otherTitles,
                )
              }
            />
          </Show>
          <button class="btn" onClick={model.back}>
            {model.globals.detailOrigin === 'catalog'
              ? 'В каталог'
              : model.globals.detailOrigin === 'watchlist'
                ? 'К списку'
                : 'На главную'}
          </button>
        </Portal>
        <Show when={model.item}>
          {(item) => (
            <>
              <Show when={item().poster}>
                <div class="movie-backdrop" aria-hidden="true">
                  <PosterImage src={item().poster} />
                </div>
              </Show>
              <div class="movie-details">
                <div class="poster-art">
                  <span class="poster-fallback">
                    {item().title.slice(0, 1)}
                  </span>
                  <PosterImage src={item().poster} lazy />
                </div>
                <div class="movie-detail-body">
                  <h2 class="movie-name">{item().title}</h2>
                  <MovieMetadata item={item()} />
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
                  </div>
                  <TitleInfo />
                </div>
              </div>
              <Show when={!model.loading}>
                <TitleComments
                  globals={model.globals}
                  item={item()}
                  query={titleInfoQuery(item())}
                  preview
                />
              </Show>
            </>
          )}
        </Show>
      </div>
      <section class="detail-torrents">
        <Show when={!model.results.length && !model.error}>
          <h2>Раздачи</h2>
        </Show>
        <Show
          when={
            model.item?.provider === 'filmix' &&
            !model.status &&
            !model.results.length
          }
        >
          <button class="btn" onClick={() => model.runSearch(true)}>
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
            <div class="release-status">
              <p role="status" class="muted">
                {model.status ||
                  'Ничего не найдено. Попробуйте другое название.'}
              </p>
              <Show when={!model.pending}>
                <button class="btn" onClick={() => model.runSearch(true)}>
                  Повторить поиск
                </button>
                <Show when={model.item?.title}>
                  <button class="btn" onClick={() => model.searchByName()}>
                    Искать по названию
                  </button>
                </Show>
              </Show>
            </div>
          </Show>
          <Show when={model.results.length}>
            <TorrentResults model={model} />
          </Show>
        </div>
      </section>
    </div>
  );
});
