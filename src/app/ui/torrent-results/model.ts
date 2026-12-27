import { action, computed, makeObservable, observable } from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../shared/lib/mobx';
import type { SearchResult } from '../../../shared/types/screens';

const qualities = [
  { value: '2160', label: '4K · 2160p' },
  { value: '1080', label: '1080p / 1080i' },
  { value: '720', label: 'HD · 720p' },
  { value: 'sd', label: 'SD' },
  { value: 'unknown', label: 'Не указано' },
];

// Some trackers omit the quality field or name only the source (e.g. UHD).
export function qualityOf(result: SearchResult) {
  const text = (result.quality || '') + ' ' + result.title;
  const resolution = text.match(
    /(?:^|\D)(?:(2160|1080|720|576|480)[pi]|\d{3,4}\s*[xх×]\s*(2160|1080|720|576|480))(?!\d)/i,
  );
  if (resolution) {
    const height = resolution[1] || resolution[2];
    return Number(height) < 720 ? 'sd' : height;
  }
  if (/\b(?:4k|uhd)\b/i.test(text)) return '2160';
  if (/\b(?:full[ .-]?hd|fhd)\b/i.test(text)) return '1080';
  if (/\bsd\b/i.test(text)) return 'sd';
  return 'unknown';
}

/** Search and details share a result list. Its filters live as long as the response. */
export abstract class TorrentResultsVM extends VM {
  results: SearchResult[];

  constructor(params: ViewModelParams) {
    super(params);
    this.results = this.globals.state.results;
    makeObservable(this, {
      results: observable.ref,
      availableQualities: computed,
      sorted: computed,
      setSort: action,
      setFilters: action,
    });
  }

  get sort() {
    return this.globals.state.sort;
  }
  get quality() {
    return this.globals.state.searchStatus?.quality || '';
  }
  get seeded() {
    return !!this.globals.state.searchStatus?.seeded;
  }
  get availableQualities() {
    const found = new Set(this.results.map(qualityOf));
    return qualities.filter(
      (option) => found.has(option.value) || option.value === this.quality,
    );
  }
  get sorted() {
    const { quality, seeded } = this;
    const matches = this.results.filter(
      (item) =>
        (!seeded || item.seeders > 0) &&
        (!quality || qualityOf(item) === quality),
    );
    return this.sort === 'size'
      ? matches.sort(
          (a, b) =>
            this.globals.sizeNumber(a.size) - this.globals.sizeNumber(b.size),
        )
      : matches;
  }
  setSort(sort: string) {
    this.globals.state.sort = sort;
  }
  setFilters(quality: string, seeded: boolean) {
    const status = this.globals.state.searchStatus;
    if (status) {
      status.quality = quality;
      status.seeded = seeded;
    }
  }

  abstract openTorrent(result: SearchResult, index: number): void;
}
