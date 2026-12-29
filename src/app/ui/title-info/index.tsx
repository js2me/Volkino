import { For, Show } from 'solid-js';
import { withViewModel } from 'mobx-view-model-solid';
import { TitleComments } from '../title-comments';
import { TitleInfoVM } from './model';
import './style.css';

export const TitleInfo = withViewModel(TitleInfoVM, ({ model }) => {
  let toggle!: HTMLButtonElement;
  return (
    <section
      class="title-info"
      ref={(element) => {
        model.root = element;
      }}
      aria-label="Рейтинги и сведения"
      onKeyDown={(event) => {
        if (model.expanded && event.target === toggle && event.keyCode === 40) {
          const selected = event.currentTarget.querySelector<HTMLButtonElement>(
            '.title-providers [aria-pressed="true"]',
          );
          if (selected) {
            event.preventDefault();
            event.stopPropagation();
            selected.focus();
            model.reveal();
          }
        }
        if (model.expanded && [8, 27, 461].includes(event.keyCode)) {
          event.preventDefault();
          event.stopPropagation();
          model.toggle();
          toggle.focus();
        }
      }}
    >
      <div class="title-info-actions">
        <button
          ref={toggle}
          class="btn title-info-toggle"
          aria-expanded={model.expanded}
          aria-controls="title-info-panel"
          onClick={model.toggle}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path
              d="m12 3 2.7 5.9 6.5.7-4.8 4.5 1.3 6.4L12 17.2l-5.7 3.3 1.3-6.4-4.8-4.5 6.5-.7Z"
              stroke-linejoin="round"
            />
          </svg>
          {model.payload?.library &&
          (model.payload.item?.id || model.payload.item?.year)
            ? 'Рейтинги и сведения в интернете'
            : 'Рейтинги и сведения'}
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path d={model.expanded ? 'm4 13 6-6 6 6' : 'm4 7 6 6 6-6'} />
          </svg>
        </button>
        <Show
          when={model.payload?.item && (model.item?.id || model.item?.year)}
        >
          <TitleComments
            globals={model.globals}
            query={model.query}
            item={model.item!}
            library={model.payload?.library}
          />
        </Show>
      </div>
      <Show when={model.expanded}>
        <div id="title-info-panel" aria-busy={model.loading}>
          <Show when={model.loading}>
            <p class="muted" role="status">
              Сверяем данные источников…
            </p>
          </Show>
          <Show when={model.response}>
            {(response) => (
              <>
                <Show when={model.ratings.length}>
                  <div class="title-ratings">
                    <For each={model.ratings}>
                      {(rating) => (
                        <div class="title-score">
                          <span class="rating-brand" data-rating={rating.name}>
                            {rating.name}
                          </span>
                          <strong>
                            {rating.value.toLocaleString('ru-RU')}
                            <span>
                              {rating.unit === '%' ? '%' : ' / ' + rating.scale}
                            </span>
                          </strong>
                          <small>
                            {rating.source}
                            {rating.votes
                              ? ' · Голосов ' +
                                rating.votes.toLocaleString('ru-RU')
                              : ''}
                            {rating.date
                              ? ' · ' +
                                rating.date.split('-').reverse().join('.')
                              : ''}
                          </small>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={model.current}>
                  {(current) => (
                    <>
                      <Show
                        when={model.descriptions.length > 1}
                        fallback={<p class="muted">{current().source}</p>}
                      >
                        <div
                          class="title-providers"
                          role="group"
                          aria-label="Источник сведений"
                        >
                          <For each={model.descriptions}>
                            {(source) => (
                              <button
                                class="btn"
                                aria-pressed={source === current()}
                                onClick={() => model.choose(source.source)}
                              >
                                {source.source}
                              </button>
                            )}
                          </For>
                        </div>
                      </Show>
                      <article class="title-facts">
                        <Show
                          when={
                            current().title &&
                            current().title !== model.item?.title
                          }
                        >
                          <h3>
                            {current().title}
                            {current().year ? ' · ' + current().year : ''}
                          </h3>
                        </Show>
                        <For each={current().facts}>
                          {(fact) => (
                            <p>
                              <span>{fact.label}</span> {fact.value}
                            </p>
                          )}
                        </For>
                        <Show
                          when={
                            current().description &&
                            current().description !== model.item?.description
                          }
                        >
                          <p class="title-description">
                            {current().description}
                          </p>
                        </Show>
                      </article>
                    </>
                  )}
                </Show>
                <Show
                  when={
                    !response().sources.length && !response().unavailable.length
                  }
                >
                  <p class="muted" role="status">
                    Точных совпадений в других источниках нет.
                  </p>
                </Show>
              </>
            )}
          </Show>
          <Show when={model.failed || model.data?.unavailable.length}>
            <div class="title-unavailable">
              <p class="muted" role="status">
                {model.failed
                  ? 'Не удалось загрузить сведения.'
                  : 'Нет ответа от ' + model.data?.unavailable.join(', ') + '.'}
              </p>
              <button
                class="btn"
                onClick={() => {
                  toggle.focus();
                  model.load();
                }}
              >
                Повторить запрос
              </button>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  );
});
