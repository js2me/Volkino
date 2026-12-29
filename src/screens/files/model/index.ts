import {
  action,
  computed,
  makeObservable,
  observable,
  runInAction,
} from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../../shared/lib/mobx';
import type {
  FilesRequest,
  DownloadItem,
  FilmixPost,
  MediaFile,
  Torrent,
} from '../../../app/services/types';
import type { HistoryItem } from '../../../shared/types/screens';
import { labelTorrentFiles } from '../../../app/services/episode-labels';
import {
  episodeSuggestion,
  previousFilmixFile,
} from '../../../app/services/episode';
import {
  onlineKey,
  providerNames,
  type OnlinePost,
} from '../../../app/services/online';
import { watchState } from '../../../app/services/history';
import type { CatalogItem } from '../../../globals/catalog';

export class FilesVM extends VM {
  saving: number[] = [];
  saved: number[] = [];
  loading = false;
  error = '';
  timedOut = false;
  post: FilmixPost | null = null;
  onlinePost: OnlinePost | null = null;
  onlineSeason = 0;
  showFileNames = false;
  private request = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly intent: FilesRequest | null;
  constructor(params: ViewModelParams) {
    super(params);
    this.intent = this.globals.filesRequest;
    makeObservable(this, {
      saving: observable.ref,
      saved: observable.ref,
      save: action.bound,
      loading: observable,
      error: observable,
      timedOut: observable,
      post: observable.ref,
      onlinePost: observable.ref,
      onlineSeason: observable,
      showFileNames: observable,
      hasEpisodeLabels: computed,
      toggleFileNames: action.bound,
      infoItem: computed,
      seasons: computed,
      qualityLevels: computed,
      suggestion: computed,
      load: action.bound,
      setFilter: action.bound,
      play: action.bound,
      back: action.bound,
    });
  }
  protected didMount() {
    this.load();
  }
  protected willUnmount() {
    clearTimeout(this.timer);
  }
  load() {
    const intent = this.intent;
    if (!intent) return;
    const request = ++this.request;
    clearTimeout(this.timer);
    this.loading = true;
    this.error = '';
    this.timedOut = false;
    this.post = null;
    this.onlinePost = null;
    this.showFileNames = false;
    const globals = this.globals;
    globals.source = intent.source;
    globals.hash = '';
    globals.files = [];
    globals.seriesFiles = undefined;
    globals.torrent = { title: intent.title };
    globals.pageTitle = intent.title;
    if (intent.source === 'online') {
      globals.onlineRef = intent.online;
      globals.originalLink = onlineKey(intent.online);
      globals.api<OnlinePost>(
        'online/post?provider=' +
          intent.online.provider +
          '&id=' +
          encodeURIComponent(intent.online.id),
        null,
        (error, data) => {
          if (this.unmountSignal.aborted || request !== this.request) return;
          runInAction(() => {
            this.loading = false;
            if (error || !data.files.length) {
              this.error = error?.message || 'У источника нет доступных видео.';
              this.focusFirst();
              return;
            }
            this.onlinePost = data;
            if (data.isSeries) globals.seriesFiles = data.files;
            globals.torrent = { title: data.title };
            globals.pageTitle = data.title;
            const previous =
              intent.resume ||
              globals
                .history()
                .find(
                  (item) =>
                    item.source === 'online' &&
                    item.link === globals.originalLink &&
                    watchState(item) !== 'opened' &&
                    data.files.some((file) => file.id === item.fileId),
                );
            const selected = data.files.find(
              (file) => file.id === previous?.fileId,
            );
            this.onlineSeason = selected?.season ?? this.seasons[0] ?? 0;
            globals.onlineQuality = previous?.quality || 0;
            this.applyFilters();
            this.afterFiles(intent.resume);
            if (intent.resume && !selected)
              globals.toast(
                'Этого видео больше нет в списке. Выберите другое.',
              );
          });
        },
      );
    } else if (intent.source === 'filmix') {
      globals.filmixId = intent.id;
      globals.originalLink = 'filmix:' + intent.id;
      globals.api<FilmixPost>(
        'filmix/post?id=' + intent.id,
        null,
        (error, data) => {
          if (this.unmountSignal.aborted || request !== this.request) return;
          runInAction(() => {
            this.loading = false;
            this.error = error?.message || '';
            if (error) {
              this.focusFirst();
              return;
            }
            this.post = data;
            if (data.isSeries) globals.seriesFiles = data.files;
            globals.torrent = { title: data.title };
            globals.pageTitle = data.title;
            const previous = previousFilmixFile(
              data,
              intent.id,
              globals.history(),
              intent.resume,
            );
            globals.filmixVoice = previous?.voice || data.voices[0];
            globals.filmixSeason = previous?.season ?? data.seasons[0];
            globals.filmixQuality = intent.resume?.quality || data.maxQuality;
            this.applyFilters();
            this.afterFiles(intent.resume);
          });
        },
      );
    } else {
      globals.api<Torrent & { hash: string }>(
        'add',
        { link: intent.link, title: intent.title },
        (error, data) => {
          if (this.unmountSignal.aborted || request !== this.request) return;
          runInAction(() => {
            if (error) {
              this.loading = false;
              this.error = error.message;
              this.focusFirst();
              return;
            }
            globals.hash = data.hash;
            globals.torrent = data;
            globals.originalLink = intent.link;
            this.poll(request, Date.now(), intent.resume);
          });
        },
      );
    }
  }
  get infoItem(): CatalogItem | undefined {
    const post = this.onlinePost || this.post;
    if (!post) return;
    const id =
      this.intent?.source === 'filmix'
        ? 'filmix:' + this.intent.id
        : this.onlinePost?.titleKey || '';
    if (!id && !this.onlinePost?.year && !this.onlinePost?.info) return;
    return {
      id,
      title: post.title,
      type: post.isSeries ? 'tv' : 'movie',
      year: this.onlinePost?.year,
      originalTitle: this.onlinePost?.originalTitle,
    };
  }
  get onlineName() {
    return this.intent?.source === 'online'
      ? providerNames[this.intent.online.provider]
      : '';
  }
  get seasons() {
    const seasons = new Set<number>();
    this.onlinePost?.files.forEach((file) => {
      if (file.season !== undefined) seasons.add(file.season);
    });
    return Array.from(seasons).sort(
      (a, b) => (a || Infinity) - (b || Infinity),
    );
  }
  get qualityLevels() {
    const levels = new Set<number>();
    (this.onlinePost ? this.globals.files : this.post?.files)?.forEach((file) =>
      file.qualities?.forEach((q) => levels.add(q)),
    );
    return Array.from(levels).sort((a, b) => b - a);
  }
  get hasEpisodeLabels() {
    return (
      this.globals.source === 'torrent' &&
      this.globals.files.some((file) => file.episodeLabel)
    );
  }
  toggleFileNames() {
    this.showFileNames = !this.showFileNames;
  }
  fileTitle(file: MediaFile) {
    return this.showFileNames ? file.path : file.episodeLabel || file.path;
  }
  get suggestion() {
    const { source, hash, filmixId, files } = this.globals;
    if (
      source === 'torrent'
        ? files.length < 2
        : !(this.onlinePost || this.post)?.isSeries
    )
      return;
    return episodeSuggestion(files, this.globals.history(), {
      source,
      hash,
      filmixId,
      online: this.globals.onlineRef,
    });
  }
  private applyFilters() {
    const globals = this.globals;
    if (this.onlinePost) {
      globals.files = this.onlinePost.files.filter(
        (file) =>
          file.season === undefined || file.season === this.onlineSeason,
      );
      if (!this.qualityLevels.includes(globals.onlineQuality))
        globals.onlineQuality = 0;
      return;
    }
    if (!this.post) return;
    let files = this.post.files.filter(
      (file) =>
        file.season === globals.filmixSeason &&
        file.voice === globals.filmixVoice,
    );
    if (!files.length) {
      const fallback = this.post.files.find(
        (file) => file.season === globals.filmixSeason,
      );
      if (fallback) {
        globals.filmixVoice = fallback.voice || '';
        files = this.post.files.filter(
          (file) =>
            file.season === globals.filmixSeason &&
            file.voice === globals.filmixVoice,
        );
      }
    }
    globals.files = files.sort((a, b) => a.id - b.id);
    if (!this.qualityLevels.includes(globals.filmixQuality))
      globals.filmixQuality =
        this.qualityLevels.find((q) => q <= globals.filmixQuality) ||
        this.qualityLevels[0];
  }
  setFilter(key: 'voice' | 'season' | 'quality', value: string) {
    if (this.onlinePost) {
      if (key === 'season') this.onlineSeason = Number(value);
      if (key === 'quality') this.globals.onlineQuality = Number(value);
    } else if (key === 'voice') this.globals.filmixVoice = value;
    else if (key === 'season') this.globals.filmixSeason = Number(value);
    else this.globals.filmixQuality = Number(value);
    this.applyFilters();
    this.saved = [];
  }
  private poll(request: number, started: number, resume?: HistoryItem) {
    this.globals.api<{ torrent: Torrent; files: MediaFile[] }>(
      'status?hash=' + encodeURIComponent(this.globals.hash),
      null,
      (error, data) => {
        if (this.unmountSignal.aborted || request !== this.request) return;
        runInAction(() => {
          if (error) {
            this.loading = false;
            this.error = error.message;
            this.focusFirst();
            return;
          }
          this.globals.torrent = data.torrent;
          if (data.files.length) {
            const title =
              data.torrent.title?.trim() ||
              data.torrent.name?.trim() ||
              this.intent?.title;
            this.globals.files = labelTorrentFiles(
              data.files,
              title,
              data.torrent.name,
            );
            this.loading = false;
            this.globals.pageTitle = title || 'Выберите файл';
            this.afterFiles(resume);
            return;
          }
          if (Date.now() - started > 120000) {
            this.loading = false;
            this.timedOut = true;
            this.focusFirst();
            return;
          }
          this.timer = setTimeout(
            () => this.poll(request, started, resume),
            2000,
          );
        });
      },
    );
  }
  private focusFirst() {
    this.afterRender((root) =>
      root.querySelector<HTMLElement>('input,button,select')?.focus(),
    );
  }
  private afterFiles(resume?: HistoryItem) {
    this.afterRender((root) => {
      (
        root.querySelector<HTMLElement>('.episode-shortcut') ||
        root.querySelector<HTMLElement>('select, .file-card') ||
        root.querySelector<HTMLElement>('input,button,select')
      )?.focus();
      const file =
        resume && this.globals.files.find((file) => file.id === resume.fileId);
      if (file) this.globals.player?.play(file, resume.position || 0);
    });
  }
  save(file: MediaFile) {
    if (this.globals.source === 'online') return;
    if (this.saving.includes(file.id) || this.saved.includes(file.id)) return;
    this.saving = [...this.saving, file.id];
    const globals = this.globals;
    const body =
      globals.source === 'filmix'
        ? {
            source: 'filmix',
            id: globals.filmixId,
            fileId: file.id,
            voice: file.voice,
            quality: globals.filmixQuality,
          }
        : {
            source: 'torrent',
            hash: globals.hash,
            fileId: file.id,
            ...(file.episodeLabel && { episodeLabel: file.episodeLabel }),
          };
    globals.api<DownloadItem>('downloads/save', body, (error) => {
      if (this.unmountSignal.aborted) return;
      runInAction(() => {
        this.saving = this.saving.filter((id) => id !== file.id);
        if (!error) this.saved = [...this.saved, file.id];
        globals.toast(
          error?.message ||
            'Видео добавлено в «Скачанное». Дождитесь завершения загрузки.',
        );
      });
    });
  }
  play(file: MediaFile) {
    this.globals.player?.selectFile(file);
  }
  back() {
    this.globals.returnToResults();
  }
}
