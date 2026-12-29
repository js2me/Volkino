import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { Dynamic, Portal } from 'solid-js/web';
import type { Globals } from '../../../globals';
import type { CatalogItem } from '../../../globals/catalog';
import { createComments, names, type Entry, type Filter } from './model';
import { bindNavigation, focusComment } from './navigation';
import './style.css';

const pageSize = 10;
const tabs: Filter[] = ['all', 'cub', 'kinorium', 'myshows'];
const labels = { ...names, all: 'Все', myshows: 'По сериям' };

function Comment(props: { entry: Entry }) {
  const { author, source, origin, date, likes, rating, text } = props.entry;
  const quote = source === 'kinorium';
  const spoiler = quote || props.entry.spoiler;
  const [expanded, expand] = createSignal(false);
  const long = text.length > 280;
  const canToggle = spoiler || long;
  const excerpt =
    text
      .slice(0, 280)
      .replace(/[\ud800-\udbff]$/, '')
      .trim() + '…';

  return (
    <Dynamic
      component={canToggle ? 'button' : 'article'}
      class="comment-entry"
      tabIndex={0}
      aria-expanded={canToggle ? expanded() : undefined}
      onClick={canToggle ? () => expand(!expanded()) : undefined}
    >
      <span class="comment-byline">
        <strong>{author || 'Зритель'}</strong>
        <span class="comment-source">
          {names[source]}
          {quote ? ' · цитата' : ''}
        </span>
        <Show when={date}>
          <time dateTime={date}>{date.split('-').reverse().join('.')}</time>
        </Show>
        <Show when={rating != null}>
          <span class="comment-rating">
            ★ {rating?.toLocaleString('ru-RU')} / 10
          </span>
        </Show>
        <Show when={!!likes}>
          <span
            class="comment-likes"
            aria-label={'Отметок «Нравится» ' + likes}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path d="M20 5a5.3 5.3 0 0 0-7.5 0l-.5.5-.5-.5A5.3 5.3 0 1 0 4 12.5l8 8 8-8A5.3 5.3 0 0 0 20 5Z" />
            </svg>
            {likes?.toLocaleString('ru-RU')}
          </span>
        </Show>
      </span>
      <Show when={!spoiler || expanded()}>
        <span class="comment-copy" dir="auto">
          {long && !expanded() ? excerpt : text}
        </span>
      </Show>
      <Show when={canToggle}>
        <span class="comment-action">
          {spoiler
            ? expanded()
              ? 'Скрыть спойлер'
              : quote
                ? 'Возможен спойлер · Показать'
                : 'Показать спойлер'
            : expanded()
              ? 'Свернуть'
              : 'Читать полностью'}
        </span>
      </Show>
      <Show when={quote}>
        <span class="comment-credit">
          {origin?.startsWith('ru.kinorium.com/') ? origin : 'ru.kinorium.com'}
        </span>
      </Show>
    </Dynamic>
  );
}

interface Props {
  globals: Globals;
  item: CatalogItem;
  query: string;
  library?: boolean;
  preview?: boolean;
}

function CommentsDialog(
  props: Props & {
    close: () => void;
    model?: ReturnType<typeof createComments>;
  },
) {
  const model = props.model || createComments(props.globals, props.query);
  const [limit, setLimit] = createSignal(pageSize);
  const series = props.item.type === 'tv';
  const episodes = () => model.episodeFeed()?.episodes || [];
  const current = () => model.episodeFeed()?.current;
  const seasons = () =>
    Array.from(new Set(episodes().map((item) => item.season)));
  let list!: HTMLDivElement;
  let filters!: HTMLDivElement;

  function reset() {
    list.scrollTop = 0;
    setLimit(pageSize);
  }
  function select(season: number, number?: number) {
    const entry = episodes().find(
      (item) =>
        item.season === season &&
        (number === undefined || item.number === number),
    );
    if (entry) {
      reset();
      model.episode(entry);
    }
  }
  function more() {
    const first = limit();
    setLimit(first + pageSize);
    focusComment(list.querySelectorAll<HTMLElement>('.comment-entry')[first]);
  }

  return (
    <div
      class="comments-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.close();
      }}
    >
      <section
        ref={(element) => bindNavigation(element, props.globals, props.close)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="comments-heading"
        aria-describedby="comments-title"
        class="comments-dialog"
      >
        <header class="comments-header">
          <div>
            <h2 id="comments-heading">Комментарии</h2>
            <p id="comments-title">
              <span>{props.item.title}</span>
              {props.item.year ? ' · ' + props.item.year : ''}
            </p>
          </div>
          <button
            class="comments-close"
            onClick={props.close}
            aria-label="Закрыть комментарии"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path d="M5 5 19 19M19 5 5 19" />
            </svg>
          </button>
        </header>
        <div
          ref={filters}
          class="comments-tabs comments-controls"
          role="tablist"
          aria-label="Источник комментариев"
        >
          <For each={series ? tabs : tabs.slice(0, 3)}>
            {(key) => (
              <button
                role="tab"
                aria-selected={model.filter() === key}
                aria-controls="comments-panel"
                onClick={() => {
                  reset();
                  model.choose(key);
                }}
              >
                {labels[key]}
              </button>
            )}
          </For>
        </div>
        <Show when={model.filter() === 'myshows'}>
          <div class="comments-episodes comments-controls">
            <Show when={current() && episodes().length}>
              <select
                aria-label="Сезон"
                onChange={(event) => select(Number(event.currentTarget.value))}
              >
                <For each={seasons()}>
                  {(season) => (
                    <option
                      value={season}
                      selected={season === current()?.season}
                    >
                      {season ? 'Сезон ' + season : 'Спецвыпуски'}
                    </option>
                  )}
                </For>
              </select>
              <select
                aria-label="Серия"
                onChange={(event) =>
                  select(current()!.season, Number(event.currentTarget.value))
                }
              >
                <For
                  each={episodes().filter(
                    (item) => item.season === current()?.season,
                  )}
                >
                  {(item) => (
                    <option
                      value={item.number}
                      selected={item.number === current()?.number}
                    >
                      Серия {item.number}
                    </option>
                  )}
                </For>
              </select>
            </Show>
            <span>
              MyShows.me · Возможны спойлеры к серии
              <Show
                when={model.episodeFeed()?.origin?.startsWith('myshows.me/')}
              >
                <small>{model.episodeFeed()?.origin}</small>
              </Show>
            </span>
          </div>
        </Show>
        <div
          ref={list}
          id="comments-panel"
          class="comments-list"
          role="tabpanel"
          aria-label={labels[model.filter()]}
        >
          <Show when={model.loading().length}>
            <p role="status">
              Загружаем комментарии · {model.loading().join(', ')}…
            </p>
          </Show>
          <For each={model.failed()}>
            {(feed) => (
              <div class="comments-error">
                <span role="status">
                  {names[feed.source]} временно недоступен
                </span>
                <button
                  class="btn"
                  aria-label={'Повторить запрос · ' + names[feed.source]}
                  onClick={() => {
                    filters
                      .querySelector<HTMLElement>('[aria-selected="true"]')
                      ?.focus();
                    model.retry(feed);
                  }}
                >
                  Повторить
                </button>
              </div>
            )}
          </For>
          <Show
            when={
              !model.loading().length &&
              !model.failed().length &&
              !model.entries().length
            }
          >
            <p role="status" class="comments-empty">
              Комментариев пока нет.
            </p>
          </Show>
          <For each={model.entries().slice(0, limit())}>
            {(entry) => <Comment entry={entry} />}
          </For>
          <Show when={model.entries().length > limit()}>
            <button class="btn comments-more" onClick={more}>
              Показать ещё
            </button>
          </Show>
        </div>
      </section>
    </div>
  );
}

function CommentPreview(props: { entry: Entry }) {
  const { author, source, spoiler, rating, text } = props.entry;
  return (
    <article class="comment-preview">
      <div>
        <strong>{author || 'Зритель'}</strong>
        <span>{names[source]}</span>
        <Show when={rating != null}>
          <span class="comment-rating">
            ★ {rating?.toLocaleString('ru-RU')}
          </span>
        </Show>
      </div>
      <p dir="auto">
        {source === 'kinorium'
          ? 'Возможен спойлер'
          : spoiler
            ? 'Скрытый спойлер'
            : text}
      </p>
    </article>
  );
}

function CommentsSection(props: Props) {
  // Library metadata is only sent after the viewer explicitly opens the dialog.
  const model =
    props.preview && !props.library
      ? createComments(props.globals, props.query, true)
      : undefined;
  const [open, setOpen] = createSignal(false);
  let toggle: HTMLButtonElement | undefined;
  function close() {
    setOpen(false);
    model?.choose('all');
    focusComment(
      toggle?.isConnected
        ? toggle
        : document.querySelector<HTMLElement>('.title-info-toggle') ||
            undefined,
    );
  }
  if (model) {
    createEffect(() => {
      model.preview();
      const active = document.activeElement;
      if (active?.closest('.detail-torrents')) {
        active.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  function button() {
    // Empty movie results remove the trigger, including after a retry.
    if (model)
      onCleanup(() => {
        if (document.activeElement === toggle)
          document.querySelector<HTMLElement>('.title-info-toggle')?.focus();
      });
    return (
      <button
        ref={toggle}
        class="btn title-comments-toggle"
        aria-haspopup="dialog"
        aria-expanded={open()}
        onClick={() => setOpen(true)}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M6 18H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-7l-6 4zM7 8h10M7 13h6" />
        </svg>
        {props.library
          ? 'Комментарии в интернете'
          : model
            ? 'Все комментарии'
            : 'Комментарии'}
      </button>
    );
  }
  return (
    <>
      {model ? (
        <Show
          when={
            props.item.type === 'tv' ||
            model.preview().loading ||
            model.preview().entries.length ||
            model.preview().failed.length ||
            open()
          }
        >
          <section class="comments-preview" aria-label="Комментарии">
            <div class="comments-preview-row">
              <For each={model.preview().entries}>
                {(entry) => <CommentPreview entry={entry} />}
              </For>
            </div>
            <div class="comments-preview-actions">
              {button()}
              <For each={model.preview().failed}>
                {(feed) => (
                  <button
                    class="btn"
                    onClick={() => {
                      toggle?.focus();
                      model.retry(feed);
                    }}
                  >
                    Повторить · {names[feed.source]}
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>
      ) : (
        button()
      )}
      <Show when={open()}>
        <Portal>
          <CommentsDialog {...props} model={model} close={close} />
        </Portal>
      </Show>
    </>
  );
}

export function TitleComments(props: Props) {
  return (
    <Show when={props.query} keyed>
      {(query) => <CommentsSection {...props} query={query} />}
    </Show>
  );
}
