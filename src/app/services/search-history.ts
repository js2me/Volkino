export interface RecentSearch {
  query: string;
  source: 'torrent' | 'online';
}
export interface SearchHistory {
  enabled: boolean;
  items: RecentSearch[];
}

const key = 'tw-search-history';
const limit = 10;

// Do not send pasted links to autocomplete or keep them in the title history.
export function isTitle(query: string) {
  return (
    query.length >= 2 &&
    query.length <= 160 &&
    !/(?:magnet:|:\/\/)/i.test(query)
  );
}

export function recentSearches(value: unknown): RecentSearch[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: RecentSearch[] = [];
  for (const item of value) {
    if (
      typeof item?.query !== 'string' ||
      (item.source !== 'torrent' &&
        item.source !== 'filmix' &&
        item.source !== 'online')
    )
      continue;
    const query = item.query.trim();
    if (!isTitle(query)) continue;
    const source = item.source === 'online' ? 'online' : 'torrent';
    const id = source + ':' + query.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({ query, source });
    if (items.length === limit) break;
  }
  return items;
}

export function loadSearchHistory(): SearchHistory {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      enabled: data?.enabled !== false,
      items: recentSearches(data?.items),
    };
  } catch {
    return { enabled: false, items: [] };
  }
}

export function saveSearchHistory(history: SearchHistory) {
  localStorage.setItem(key, JSON.stringify(history));
}
