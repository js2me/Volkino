import { For, Show } from 'solid-js';
import { TorrentRow } from '../torrent-row';
import type { TorrentResultsVM } from './model';
import './style.css';

export function TorrentResults(props: { model: TorrentResultsVM }) {
  const model = props.model;
  let qualitySelect!: HTMLSelectElement;
  return (
    <div class="torrent-results">
      <div class="torrent-tools">
        <div class="torrent-summary">
          <h2 aria-live="polite">
            Раздачи{' '}
            <span>
              {model.sorted.length}
              <Show when={model.quality || model.seeded}>
                {' '}
                из {model.results.length}
              </Show>
            </span>
          </h2>
          <Show when={model.quality || model.seeded}>
            <button
              class="btn"
              onClick={() => {
                model.setFilters('', false);
                qualitySelect.focus();
              }}
            >
              Сбросить фильтры
            </button>
          </Show>
        </div>
        <select
          id="torrent-quality"
          ref={qualitySelect}
          class="input"
          aria-label="Качество видео"
          onChange={(event) =>
            model.setFilters(event.currentTarget.value, model.seeded)
          }
        >
          <option value="" selected={!model.quality}>
            Любое качество
          </option>
          <For each={model.availableQualities}>
            {(option) => (
              <option
                value={option.value}
                selected={model.quality === option.value}
              >
                {option.label}
              </option>
            )}
          </For>
        </select>
        <button
          class="btn torrent-seeded"
          aria-pressed={model.seeded}
          onClick={() => model.setFilters(model.quality, !model.seeded)}
        >
          <span class="torrent-check" aria-hidden="true">
            {model.seeded ? '✓' : ''}
          </span>
          Только с сидами
        </button>
        <select
          id="torrent-sort"
          class="input sort"
          aria-label="Сортировка"
          onChange={(event) => model.setSort(event.currentTarget.value)}
        >
          <option value="seeders" selected={model.sort === 'seeders'}>
            Сначала больше сидов
          </option>
          <option value="size" selected={model.sort === 'size'}>
            Сначала меньше размер
          </option>
        </select>
      </div>
      <Show when={model.notice}>
        <div class="release-notice">
          <span role="status">{model.notice}</span>
          <button
            class="btn release-refresh"
            aria-disabled={model.pending}
            onClick={model.refresh}
          >
            {model.pending ? 'Поиск…' : 'Обновить раздачи'}
          </button>
        </div>
      </Show>
      <Show when={!model.sorted.length}>
        <p class="muted" role="status">
          По этим фильтрам раздач нет. Выберите другое качество или сбросьте
          фильтры.
        </p>
      </Show>
      <For each={model.sorted}>
        {(result, index) => (
          <TorrentRow
            number={index() + 1}
            title={result.title}
            meta={[
              { text: model.globals.bytes(result.size) },
              { text: '↑ ' + result.seeders + ' сидов', cls: 'seed' },
              { text: result.tracker },
              { text: result.quality },
            ]}
            onOpen={() => model.openTorrent(result, index())}
          />
        )}
      </For>
    </div>
  );
}
