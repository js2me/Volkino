import { displayTitle } from '../../../app/services/episode-labels';
import type { HistoryItem } from '../../../shared/types/screens';

// Shorten release names for the home row only. Keep the original for replay.
function releaseName(name: string) {
  return name
    .split(
      /\s+\/\s+|\s+\[|\s+\((?:19|20)\d\d\)|[ ._-]+(?:WEB[ .-]?(?:DL|Rip)|BluRay|BDRip|(?:720|1080|2160)p|S\d{1,2}E\d+)\b/i,
    )[0]
    .replace(/\.(?:mkv|mp4|avi|mov|m4v|webm)$/i, '')
    .replace(/[._]+/g, ' ')
    .trim();
}

export function continueLabels(item: HistoryItem) {
  const file = displayTitle(item);
  const title =
    (item.source ? item.torrentTitle : releaseName(item.torrentTitle || '')) ||
    releaseName(file) ||
    file;
  let episode = file;
  if (episode === title || (!item.source && /\.[a-z0-9]{2,4}$/i.test(episode)))
    episode = '';
  if (episode && item.season && !/сезон/i.test(episode))
    episode = `Сезон ${item.season} · ${episode}`;
  return { title, episode };
}
