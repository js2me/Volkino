import { For, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { withViewModel } from 'mobx-view-model-solid';
import { FilesVM } from '../model';
import { ScreenMessage } from '../../../app/ui/screen-message';
import { Field } from '../../../app/ui/field';
import { TitleInfo } from '../../../app/ui/title-info';
import { isLibrary } from '../../../app/services/online';
import './episode.css';

function shortcutLabel(model: FilesVM, position: number) {
  if (position >= 1) return 'Продолжить с ' + model.globals.time(position);
  if (position > 0) return 'Продолжить просмотр';
  return model.globals.source !== 'torrent' ||
    model.suggestion?.file.episodeLabel
    ? 'Следующая серия'
    : 'Следующий файл';
}

function OnlineFilters(props: { model: FilesVM }) {
  const model = props.model;
  return (
    <>
      <div class="filmix-filters">
        <Show when={model.seasons.length > 1}>
          <Field id="online-season" label="Сезон">
            <select
              id="online-season"
              class="input"
              value={String(model.onlineSeason)}
              onChange={(event) =>
                model.setFilter('season', event.currentTarget.value)
              }
            >
              <For each={model.seasons}>
                {(season) => (
                  <option value={String(season)}>
                    {season ? 'Сезон ' + season : 'Спецвыпуски'}
                  </option>
                )}
              </For>
            </select>
          </Field>
        </Show>
        <Show when={model.qualityLevels.length > 1}>
          <Field id="online-quality" label="Качество до">
            <select
              id="online-quality"
              class="input"
              value={String(model.globals.onlineQuality)}
              onChange={(event) =>
                model.setFilter('quality', event.currentTarget.value)
              }
            >
              <option value="0">Авто</option>
              <For each={model.qualityLevels}>
                {(quality) => (
                  <option value={String(quality)}>{quality}p</option>
                )}
              </For>
            </select>
          </Field>
        </Show>
      </div>
      <p class="muted">
        {model.onlineName} · {model.globals.files.length} видео · история
        сохраняется на устройстве
      </p>
    </>
  );
}

export const Files = withViewModel(FilesVM, ({ model }) => {
  return (
    <div
      ref={(element) => {
        model.root = element;
      }}
    >
      <Portal mount={document.getElementById('screen-header-tools')!}>
        <button class="btn mobile-back" onClick={model.back}>
          ← Назад
        </button>
      </Portal>
      <Show when={model.loading}>
        <ScreenMessage
          title={
            model.globals.source === 'online'
              ? 'Открываем ' + model.onlineName + '…'
              : model.globals.source === 'filmix'
                ? 'Получаем видео Filmix…'
                : 'Получаем список файлов…'
          }
          text={
            model.globals.source === 'online'
              ? 'Проверяем доступные видео и качество.'
              : model.globals.source === 'filmix'
                ? 'Загружаем озвучки, сезоны и доступное качество.'
                : 'TorrServer ищет участников раздачи и метаданные. Это может занять до двух минут.'
          }
          busy
        />
      </Show>
      <Show when={model.error || model.timedOut}>
        <ScreenMessage
          title={
            model.timedOut
              ? 'Метаданные пока не получены'
              : model.globals.source === 'filmix'
                ? 'Не удалось открыть Filmix'
                : 'Не удалось получить файлы'
          }
          text={
            model.error ||
            'Возможно, у раздачи нет доступных участников. Попробуйте другую раздачу или повторите запрос.'
          }
        >
          <button class="btn" onClick={() => model.load()}>
            {model.timedOut ? 'Подождать ещё' : 'Повторить'}
          </button>
          <button class="btn" onClick={model.back}>
            Назад
          </button>
        </ScreenMessage>
      </Show>
      <Show when={!model.loading && !model.error && !model.timedOut}>
        <Show
          when={model.globals.source === 'filmix' && model.post}
          fallback={
            <Show
              when={model.globals.source !== 'online'}
              fallback={<OnlineFilters model={model} />}
            >
              <div class="statusbar file-status">
                <Show when={model.hasEpisodeLabels}>
                  <button
                    class="btn file-name-toggle"
                    aria-pressed={model.showFileNames}
                    onClick={model.toggleFileNames}
                  >
                    <span aria-hidden="true" />
                    Имена файлов
                  </button>
                </Show>
                <span>
                  ↓ {model.globals.bytes(model.globals.torrent?.download_speed)}
                  /с
                </span>
                <span>Пиры: {model.globals.torrent?.active_peers || 0}</span>
                <span>
                  Сиды: {model.globals.torrent?.connected_seeders || 0}
                </span>
                <span>
                  Размер:{' '}
                  {model.globals.bytes(model.globals.torrent?.torrent_size)}
                </span>
              </div>
            </Show>
          }
        >
          {(post) => (
            <>
              <div class="filmix-filters">
                <Field id="filmix-voice" label="Озвучка">
                  <select
                    id="filmix-voice"
                    class="input"
                    value={model.globals.filmixVoice}
                    onChange={(event) =>
                      model.setFilter('voice', event.currentTarget.value)
                    }
                  >
                    <For each={post().voices}>
                      {(voice) => <option value={voice}>{voice}</option>}
                    </For>
                  </select>
                </Field>
                <Field id="filmix-season" label="Сезон">
                  <select
                    id="filmix-season"
                    class="input"
                    value={String(model.globals.filmixSeason)}
                    onChange={(event) =>
                      model.setFilter('season', event.currentTarget.value)
                    }
                  >
                    <For each={post().seasons}>
                      {(season) => (
                        <option value={String(season)}>
                          {season
                            ? 'Сезон ' + season
                            : post().isSeries
                              ? 'Спецвыпуски'
                              : 'Фильм'}
                        </option>
                      )}
                    </For>
                  </select>
                </Field>
                <Field id="filmix-quality" label="Качество до">
                  <select
                    id="filmix-quality"
                    class="input"
                    value={String(model.globals.filmixQuality)}
                    onChange={(event) =>
                      model.setFilter('quality', event.currentTarget.value)
                    }
                  >
                    <For each={model.qualityLevels}>
                      {(quality) => (
                        <option value={String(quality)}>{quality}p</option>
                      )}
                    </For>
                  </select>
                </Field>
              </div>
              <p class="muted">
                Filmix · до {post().maxQuality}p для текущего аккаунта · позиция
                и просмотренные серии сохраняются на этом ТВ.
              </p>
            </>
          )}
        </Show>
        <Show when={model.infoItem} keyed>
          {(item) => (
            <TitleInfo
              payload={{
                item,
                local: model.onlinePost?.info && {
                  ...model.onlinePost.info,
                  source: model.onlineName,
                  title: item.title,
                  year: item.year || '',
                },
                library:
                  model.globals.source === 'online' &&
                  !!model.globals.onlineRef &&
                  isLibrary(model.globals.onlineRef.provider),
              }}
            />
          )}
        </Show>
        <Show
          when={model.suggestion}
          fallback={
            <p class="muted">
              Выберите видео. Плеер поддерживает перемотку, паузу и продолжение
              просмотра.
            </p>
          }
        >
          {(suggestion) => (
            <button
              class="episode-shortcut"
              onClick={() => model.play(suggestion().file)}
            >
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="currentColor"
              >
                <path d="M6 4a1 1 0 0 1 1.5-.87l13 8a1 1 0 0 1 0 1.74l-13 8A1 1 0 0 1 6 20Z" />
              </svg>
              <span>
                <strong>{shortcutLabel(model, suggestion().position)}</strong>
                {model.fileTitle(suggestion().file)}
              </span>
            </button>
          )}
        </Show>
        <For each={model.globals.files}>
          {(file, index) => (
            <div class="download-file-row">
              <button
                class="torrent file-card"
                onClick={() => model.play(file)}
              >
                <Show when={model.showFileNames || !file.episodeLabel}>
                  <span class="torrent-number">
                    {String(index() + 1).padStart(2, '0')}
                  </span>
                </Show>
                <span class="torrent-body">
                  <span class="torrent-title">{model.fileTitle(file)}</span>
                  <span class="torrent-meta">
                    <span class="file-watch-status">
                      {model.globals.fileWatchLabel(file)}
                    </span>
                    <span>
                      {model.globals.source === 'filmix'
                        ? file.voice + ' · ' + file.qualities?.join(' / ') + 'p'
                        : model.globals.source === 'online'
                          ? file.qualities?.length
                            ? file.qualities.join(' / ') + 'p'
                            : file.length
                              ? model.globals.bytes(file.length)
                              : model.onlineName
                          : model.globals.bytes(file.length)}
                    </span>
                  </span>
                </span>
                <span class="torrent-arrow">→</span>
                <span class="file-watch-track" aria-hidden="true">
                  <span
                    class="file-watch-fill"
                    data-file-id={file.id}
                    style={{ width: model.globals.fileProgress(file) + '%' }}
                  />
                </span>
              </button>
              <Show when={model.globals.source !== 'online'}>
                <button
                  class="save-video"
                  classList={{ 'is-saved': model.saved.includes(file.id) }}
                  disabled={
                    model.saving.includes(file.id) ||
                    model.saved.includes(file.id)
                  }
                  onClick={() => model.save(file)}
                  aria-label={
                    (model.saving.includes(file.id)
                      ? 'Добавляем… '
                      : model.saved.includes(file.id)
                        ? 'В скачанном: '
                        : 'Сохранить ') + model.fileTitle(file)
                  }
                  aria-busy={model.saving.includes(file.id)}
                  title={
                    model.saving.includes(file.id)
                      ? 'Добавляем…'
                      : model.saved.includes(file.id)
                        ? 'В скачанном'
                        : 'Сохранить'
                  }
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="24"
                    height="24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <Show
                      when={model.saving.includes(file.id)}
                      fallback={
                        <path
                          d={
                            model.saved.includes(file.id)
                              ? 'M5 12l4 4L19 6'
                              : 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'
                          }
                        />
                      }
                    >
                      <circle cx="5" cy="12" r="1" />
                      <circle cx="12" cy="12" r="1" />
                      <circle cx="19" cy="12" r="1" />
                    </Show>
                  </svg>
                </button>
              </Show>
            </div>
          )}
        </For>
      </Show>
    </div>
  );
});
