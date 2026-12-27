import { For, Show } from 'solid-js';
import { withViewModel } from 'mobx-view-model-solid';
import { PlayerVM, type TrackOption } from './model';
import { rateLabel, rateOptions, sleepOptions } from './playback-settings';
import './playback-settings.css';

function PlayerSelect(props: {
  id: string;
  label: string;
  options: TrackOption[];
  selection: number;
  disabled?: boolean;
  choose(id: number): void;
}) {
  return (
    <div class="player-track-select">
      <label for={props.id}>{props.label}</label>
      <select
        id={props.id}
        class="btn"
        aria-haspopup="listbox"
        aria-expanded="false"
        disabled={props.disabled}
        onChange={(event) => {
          const select = event.currentTarget;
          props.choose(Number(select.value));
          // A native decoder may reject the change or apply it asynchronously.
          select.value = String(props.selection);
        }}
      >
        <For each={props.options}>
          {(option) => (
            <option
              value={option.id}
              selected={option.id === props.selection}
              disabled={option.disabled}
            >
              {option.label}
            </option>
          )}
        </For>
      </select>
    </div>
  );
}

export const Player = withViewModel(PlayerVM, ({ model }) => (
  <div
    id="player"
    ref={(element) => {
      model.root = element;
    }}
    class={model.visible ? '' : 'hidden'}
    onPointerDown={model.onPointer}
    onMouseMove={model.onMouseMove}
    onClick={model.onVideoClick}
  >
    <video
      id="video"
      ref={(element) => {
        model.video = element;
      }}
      tabIndex={-1}
      playsinline
    />
    <div id="player-subtitle-text" aria-live="off">
      {model.subtitleText}
    </div>
    <div
      id="player-top"
      classList={{
        hidden: !model.overlay,
        'player-options-open': model.optionsOpen,
      }}
    >
      <div
        id="player-options"
        class={model.optionsOpen ? '' : 'hidden'}
        role="group"
        aria-label="Настройки воспроизведения"
      >
        <div class="player-options-actions">
          <PlayerSelect
            id="player-audio"
            label="Аудиодорожка"
            options={model.audioOptions}
            selection={model.audioSelection}
            disabled={model.audioDisabled}
            choose={model.chooseAudioTrack}
          />
          <PlayerSelect
            id="player-subtitles"
            label="Субтитры"
            options={model.subtitleOptions}
            selection={model.subtitleSelection}
            disabled={model.subtitleDisabled}
            choose={model.subtitleTrack}
          />
          <button
            id="player-audio-fix"
            class="btn"
            disabled={!model.audioFixSupported}
            onClick={model.cycleAudioFix}
          >
            Автофикс звука: {model.audioFixLabel}
          </button>
          <button id="player-fit" class="btn" onClick={model.cycleFit}>
            Изображение: {model.fitLabel}
          </button>
          <PlayerSelect
            id="player-rate"
            label="Скорость"
            options={rateOptions}
            selection={model.rate}
            choose={model.chooseRate}
          />
          <PlayerSelect
            id="player-sleep"
            label="Таймер сна"
            options={sleepOptions}
            selection={model.sleepTimer.minutes}
            choose={model.sleepTimer.set}
          />
          <button
            id="player-options-close"
            class="btn"
            onClick={model.closeOptions}
          >
            Готово
          </button>
        </div>
        <p class="player-options-hint">
          ← → — выбрать настройку · OK — открыть или изменить · ↓ / BACK —
          закрыть
        </p>
      </div>
      <h2 id="playing-title">{model.title}</h2>
      <p id="playing-status">{model.status}</p>
      <p id="audio-mode-status" class="audio-mode-status" aria-live="polite">
        {model.audioStatus}
      </p>
      <button
        id="player-back"
        class={model.backVisible ? 'btn' : 'hidden'}
        onClick={model.stop}
      >
        Назад к файлам
      </button>
    </div>
    <div id="player-controls" class={model.overlay ? '' : 'hidden'}>
      <div class="touch-controls" aria-label="Управление воспроизведением">
        <button id="touch-exit" class="btn" onClick={model.stop}>
          Назад
        </button>
        <button
          id="touch-rewind"
          class="btn"
          aria-label="Перемотать назад"
          onClick={() => model.seek(-model.step)}
        >
          −{model.step} сек
        </button>
        <button
          id="touch-pause"
          class="btn"
          aria-label="Пауза или продолжение"
          onClick={model.toggle}
        >
          {model.paused ? 'Продолжить' : 'Пауза'}
        </button>
        <button
          id="touch-forward"
          class="btn"
          aria-label="Перемотать вперёд"
          onClick={() => model.seek(model.step)}
        >
          +{model.step} сек
        </button>
        <button
          id="touch-episodes"
          class="btn"
          onClick={() =>
            model.episodesOpen ? model.closeEpisodes() : model.openEpisodes()
          }
        >
          Серии
        </button>
        <button id="touch-audio" class="btn" onClick={model.openOptions}>
          Настройки плеера
        </button>
      </div>
      <div
        id="player-timeline"
        role="slider"
        tabIndex={0}
        aria-label="Позиция просмотра"
        aria-valuemin={0}
        aria-valuemax={Math.floor(model.duration)}
        aria-valuenow={Math.floor(model.position)}
        aria-valuetext={
          model.globals.time(model.position) +
          ' из ' +
          model.globals.time(model.duration)
        }
        onClick={(event) => model.onTimelineClick(event)}
        onPointerDown={model.onPointer}
        onPointerMove={model.onPointer}
        onPointerUp={model.onPointer}
        onPointerCancel={model.onPointer}
        onLostPointerCapture={model.onPointer}
      >
        <div
          id="player-progress"
          style={{
            width:
              (model.duration ? (100 * model.position) / model.duration : 0) +
              '%',
          }}
        />
      </div>
      <div class="player-control-row">
        <div class="player-time-summary">
          <span id="player-time">
            {model.globals.time(model.position)} /{' '}
            {model.globals.time(model.duration)}
          </span>
          <Show when={model.rate !== 1}>
            <span id="player-rate-status">{rateLabel(model.rate)}</span>
          </Show>
          <Show when={model.sleepTimer.remaining > 0}>
            <span id="player-sleep-status">
              Пауза через {model.globals.time(model.sleepTimer.remaining)}
            </span>
          </Show>
        </div>
        <span>
          Нажмите или перетащите ползунок — перемотка · OK — пауза · ← → —{' '}
          <span id="player-seek-step">{model.step} сек</span> · ↓ — серии · ↑ —
          настройки плеера · Жёлтая — аудио · BACK — выйти
        </span>
      </div>
      <div id="player-episodes" class={model.episodesOpen ? '' : 'hidden'}>
        <h2>Файлы в этой папке</h2>
        <div id="episode-list" aria-label="Файлы в этой папке">
          <For each={model.episodeFiles}>
            {(file, index) => (
              <button
                class={
                  'episode-card' +
                  (model.playing?.file.id === file.id ? ' episode-current' : '')
                }
                aria-current={
                  model.playing?.file.id === file.id ? 'true' : undefined
                }
                onClick={() => model.selectEpisode(file)}
                onFocus={(event) => {
                  model.episodeIndex = index();
                  model.revealEpisode(event.currentTarget);
                  model.showOverlay();
                }}
              >
                <span class="episode-name">{model.episodeTitle(file)}</span>
                <span class="episode-watch-status">
                  {model.globals.fileWatchLabel(
                    file,
                    model.playing?.file.id === file.id,
                  )}
                </span>
                <span class="episode-meta">
                  {model.playing?.file.id === file.id
                    ? 'Сейчас смотрите'
                    : model.globals.source === 'filmix'
                      ? file.voice
                      : model.globals.bytes(file.length)}
                </span>
                <span class="file-watch-track" aria-hidden="true">
                  <span
                    class="file-watch-fill"
                    data-file-id={file.id}
                    style={{ width: model.globals.fileProgress(file) + '%' }}
                  />
                </span>
              </button>
            )}
          </For>
        </div>
        <div class="episode-hint">
          ← → — выбрать · OK — открыть · ↑ / BACK — закрыть список
        </div>
      </div>
    </div>
  </div>
));
