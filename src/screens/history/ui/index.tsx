import { For, Show } from 'solid-js';
import { useViewModel, withViewModel } from 'mobx-view-model-solid';
import { filters, HistoryVM } from '../model';
import { TorrentRow } from '../../../app/ui/torrent-row';
import { ScreenMessage } from '../../../app/ui/screen-message';
import { watchState } from '../../../app/services/history';
import { displayTitle } from '../../../app/services/episode-labels';
import { providerNames } from '../../../app/services/online';
import type { SavedHistory } from '../../../app/services/types';
import './history.css';

function dateLabel(updated: number) {
  const date = new Date(updated);
  return isNaN(date.getTime()) ? '' : date.toLocaleDateString('ru-RU');
}

function progressLabel(item: SavedHistory, model: HistoryVM) {
  switch (watchState(item)) {
    case 'finished':
      return '✓ Просмотрено · Пересмотреть';
    case 'watching':
      return (
        model.globals.time(item.position) +
        (item.duration > 0 ? ' / ' + model.globals.time(item.duration) : '')
      );
    case 'opened':
      return 'Просмотр ещё не начат';
  }
}

export const History = withViewModel(HistoryVM, () => {
  const model = useViewModel<HistoryVM>();
  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
      class="history-screen"
    >
      <Show when={model.confirming}>
        <ScreenMessage
          title="Очистить всю историю?"
          text="Удалятся все записи и позиции просмотра, включая скрытые фильтром. Скачанные видео сохранятся."
        >
          <button class="btn history-cancel" onClick={model.cancelClear}>
            Отмена
          </button>
          <button class="btn history-delete" onClick={model.clear}>
            Удалить всё
          </button>
        </ScreenMessage>
      </Show>
      <Show when={!model.confirming}>
        <Show when={model.counts.all}>
          <div class="history-toolbar">
            <div
              role="group"
              aria-label="Прогресс просмотра"
              class="history-filters"
            >
              <For each={filters}>
                {(option) => (
                  <button
                    class="btn"
                    aria-pressed={model.filter === option.id}
                    onClick={() => model.setFilter(option.id)}
                  >
                    {option.label} <span>{model.counts[option.id]}</span>
                  </button>
                )}
              </For>
            </div>
            <button class="btn history-clear" onClick={model.confirmClear}>
              Очистить историю
            </button>
          </div>
        </Show>
        <For each={model.rows}>
          {(item, index) => (
            <div class="history-row">
              <Show
                when={item !== model.removed?.item}
                fallback={
                  <>
                    <span role="status">Запись удалена</span>
                    <button class="btn history-undo" onClick={model.undo}>
                      Отменить
                    </button>
                  </>
                }
              >
                <TorrentRow
                  number={index() + 1}
                  title={displayTitle(item)}
                  meta={[
                    {
                      text: progressLabel(item, model),
                      cls: 'history-progress',
                    },
                    { text: dateLabel(item.updated) },
                    ...(item.online
                      ? [{ text: providerNames[item.online.provider] }]
                      : []),
                    { text: item.torrentTitle || item.fileName },
                  ]}
                  onOpen={() => model.open(item)}
                />
                <button
                  class="history-remove"
                  aria-label={
                    'Удалить из истории ' +
                    displayTitle(item) +
                    (item.torrentTitle ? ' · ' + item.torrentTitle : '')
                  }
                  title="Удалить из истории"
                  onClick={() => model.remove(item)}
                >
                  <svg
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7" />
                  </svg>
                </button>
              </Show>
            </div>
          )}
        </For>
        <Show when={!model.counts.all}>
          <ScreenMessage
            title="История пока пуста"
            text={
              'Здесь сохраняются последние ' +
              model.globals.historyLimit +
              ' открытых видео и позиции просмотра.'
            }
          />
        </Show>
        <Show when={model.counts.all && !model.rows.length}>
          <p class="muted" role="status">
            С таким прогрессом пока нет видео.
          </p>
        </Show>
      </Show>
    </div>
  );
});
