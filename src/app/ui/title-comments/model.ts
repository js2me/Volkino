import { createMemo, createSignal, onCleanup } from 'solid-js';
import type { Globals } from '../../../globals';

export const names = {
  cub: 'CUB',
  kinorium: 'Кинориум',
  myshows: 'MyShows.me',
};
type Source = keyof typeof names;
export type Filter = 'all' | Source;
export interface Episode {
  season: number;
  number: number;
}
interface Comment {
  id: string;
  author: string;
  date: string;
  text: string;
  spoiler: boolean;
  likes?: number;
  rating?: number;
}
interface Response {
  items: Comment[];
  unavailable: boolean;
  origin?: string;
  episodes?: Episode[];
  current?: Episode;
}
export type Entry = Comment & { source: Source; origin?: string };
interface Feed extends Response {
  source: Source;
  loading: boolean;
  items: Entry[];
}

export function createComments(globals: Globals, query: string) {
  const [feeds, setFeeds] = createSignal<Feed[]>([]);
  const [filter, setFilter] = createSignal<Filter>('all');
  const episodeFeed = () => feeds().find((feed) => feed.source === 'myshows');
  const visible = createMemo(() =>
    feeds().filter((feed) =>
      filter() === 'all' ? feed.source !== 'myshows' : feed.source === filter(),
    ),
  );
  const entries = createMemo(() =>
    visible().reduce<Entry[]>((rows, feed) => rows.concat(feed.items), []),
  );
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  function load(source: Source, current?: Episode) {
    const pending: Feed = {
      source,
      loading: true,
      items: [],
      unavailable: false,
      current,
      episodes: source === 'myshows' ? episodeFeed()?.episodes : undefined,
    };
    // Append by completion time so a second source never displaces the
    // comment already focused with the remote.
    function replace(feed: Feed) {
      setFeeds((list) => [
        ...list.filter((item) => item.source !== source),
        feed,
      ]);
    }
    replace(pending);
    const suffix = current
      ? '&season=' + current.season + '&episode=' + current.number
      : '';
    globals.api<Response>(
      'title-comments?' + query + '&source=' + source + suffix,
      null,
      (error, data) => {
        // A new episode or a new card supersedes the old request.
        if (disposed || !feeds().includes(pending)) return;
        if (error || !Array.isArray(data?.items)) {
          replace({ ...pending, loading: false, unavailable: true });
          return;
        }
        replace({
          source,
          loading: false,
          unavailable: data.unavailable,
          origin: data.origin,
          items: data.items
            .filter(
              (item) => typeof item?.text === 'string' && item.text.trim(),
            )
            .map((item) => ({
              ...item,
              source,
              origin: source === 'kinorium' ? data.origin : undefined,
            })),
          episodes: data.episodes?.length ? data.episodes : pending.episodes,
          current: data.current || current,
        });
      },
    );
  }

  load('cub');
  load('kinorium');
  return {
    filter,
    entries,
    episodeFeed,
    loading: () =>
      visible()
        .filter((feed) => feed.loading)
        .map((feed) => names[feed.source]),
    failed: () => visible().filter((feed) => feed.unavailable),
    choose(value: Filter) {
      setFilter(value);
      if (value === 'myshows' && !episodeFeed()) load('myshows');
    },
    episode(value: Episode) {
      load('myshows', value);
    },
    retry(feed: Feed) {
      load(feed.source, feed.current);
    },
  };
}
