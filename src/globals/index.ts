import {
  preferredTitle,
  createCatalogSession,
  TitleShuffle,
  type DetailOrigin,
} from './catalog';
import { Watchlist } from './watchlist';
import { createLatestSession } from './latest';
import { audioProcessor } from '../app/audio/processor';
import type { NavigationVM } from '../app/navigation/model';
import {
  action,
  computed,
  makeObservable,
  observable,
  runInAction,
} from 'mobx';
import { ViewModelStoreBase } from 'mobx-view-model';
import type {
  AppSession,
  HistoryItem,
  SearchResult,
  ServerTorrent,
} from '../shared/types/screens';
import type { CatalogItem } from './catalog';
import { APIClient } from '../app/services/api';
import * as watchHistory from '../app/services/history';
import { savedEpisodeLabel } from '../app/services/episode-labels';
import type {
  Config,
  DownloadItem,
  FilesRequest,
  FilmixResult,
  MediaFile,
  SavedHistory,
  Torrent,
  View,
} from '../app/services/types';
import type { PlayerVM } from '../app/player/model';
import {
  onlineTitle,
  type OnlineRef,
  type OnlineSession,
} from '../app/services/online';

const titles: Record<View, string> = {
  home: 'Подборки',
  latest: 'Последние добавления',
  catalog: 'Каталог',
  search: 'Поиск',
  watchlist: 'Смотреть позже',
  history: 'История просмотров',
  downloads: 'Скачанное',
  torrents: 'Торренты на сервере',
  settings: 'Настройки',
  magnet: 'Открыть торрент',
  details: 'О фильме',
  'filmix-search': 'Смотреть через Filmix',
  online: 'Ещё источники',
  files: 'Выберите файл',
};

export class Globals {
  root: HTMLElement | undefined;
  navigation?: NavigationVM;
  readonly audio = audioProcessor;
  readonly catalog = createCatalogSession();
  readonly latest = createLatestSession();
  readonly watchlist = new Watchlist();
  private readonly shuffles = {
    home: new TitleShuffle(),
    catalog: new TitleShuffle(),
    watchlist: new TitleShuffle(),
  };
  private shuffleItems: CatalogItem[] | null = null;
  readonly stores = {
    viewModels: new ViewModelStoreBase({
      vmConfig: {
        observable: {
          viewModels: { useDecorators: false },
          viewModelStores: { useDecorators: false },
        },
        resource: { read: () => ({ globals: this }) },
      },
    }),
  };
  private lifecycle = new AbortController();
  private renderRevision = 0;
  get unmountSignal() {
    return this.lifecycle.signal;
  }
  private afterRender(callback: (root: HTMLElement) => void) {
    const revision = ++this.renderRevision;
    queueMicrotask(() => {
      if (
        !this.unmountSignal.aborted &&
        revision === this.renderRevision &&
        this.root
      )
        callback(this.root);
    });
  }

  view: View | null = null;
  routeRevision = 0;
  config: Config = {};
  startupError = '';
  private startupPending = false;
  private requestedStartView: View | null = null;
  toastText = '';
  connection = 'Проверяем сервер';
  connected: boolean | null = null;
  pageTitle = '';
  source: FilesRequest['source'] = 'torrent';
  onlineRef?: OnlineRef;
  onlineQuality = 0;
  onlineSession?: OnlineSession;
  onlineReturn = false;
  state: AppSession = {
    homeData: null,
    homeScroll: 0,
    lastHomeId: null,
    query: '',
    results: [],
    sort: 'seeders',
    searchStatus: null,
  };
  historyItems: SavedHistory[] = [];
  readonly historyLimit = watchHistory.limit;
  detailItem: CatalogItem | null = null;
  detailsNeedsLoad = false;
  detailOrigin: DetailOrigin = 'home';
  detailScroll = 0;
  detailTorrentIndex = 0;
  searchFromDetail = false;
  filmixOrigin: 'latest' | 'details' | 'direct-details' | 'search' = 'search';
  private filesOrigin: View | null = null;
  filmixContext: CatalogItem | null = null;
  filmixQuery = '';
  filmixResults: FilmixResult[] | null = null;
  filmixId = 0;
  filmixVoice = '';
  filmixSeason = 0;
  filmixQuality = 0;
  hash = '';
  originalLink = '';
  torrent: Torrent | null = null;
  files: MediaFile[] = [];
  // Before filtering by season or voice on the files screen.
  seriesFiles?: MediaFile[];
  get playbackPoster() {
    const saved = this.filesRequest?.resume?.poster;
    if (saved) return saved;
    if (
      this.filesOrigin === 'details' ||
      (this.filesOrigin === 'online' &&
        this.onlineSession?.origin === 'details')
    )
      return this.detailItem?.poster;
    if (this.filesOrigin === 'filmix-search') return this.filmixContext?.poster;
  }
  filesRequest: FilesRequest | null = null;
  player?: PlayerVM;
  private client = new APIClient();
  private toastTimer?: ReturnType<typeof setTimeout>;
  private healthTimer?: ReturnType<typeof setTimeout>;
  private healthEpoch = 0;
  private historyWarning = false;

  constructor() {
    makeObservable(this, {
      view: observable,
      routeRevision: observable,
      config: observable.ref,
      startupError: observable,
      toastText: observable,
      connection: observable,
      connected: observable,
      pageTitle: observable,
      state: observable,
      historyItems: observable.ref,
      detailItem: observable.ref,
      source: observable,
      onlineRef: observable.ref,
      onlineQuality: observable,
      filmixResults: observable.ref,
      filmixVoice: observable,
      filmixSeason: observable,
      filmixQuality: observable,
      torrent: observable.ref,
      files: observable.ref,
      title: computed,
      menuView: computed,
      openDetails: action.bound,
      openTorrentLink: action.bound,
      navigate: action.bound,
      back: action.bound,
      start: action.bound,
      dispose: action.bound,
      change: action.bound,
      toast: action.bound,
      openItem: action.bound,
      pickTitle: action.bound,
      search: action.bound,
      openFilmix: action.bound,
      openOnline: action.bound,
      openOnlineFiles: action.bound,
      leaveOnline: action.bound,
      filmixSearch: action.bound,
      openSearch: action.bound,
      openTorrent: action.bound,
      resume: action.bound,
      playDownload: action.bound,
      replaceHistory: action.bound,
      returnToResults: action.bound,
      leaveFilmix: action.bound,
      saveHistory: action.bound,
    });
  }
  start() {
    this.startupPending = true;
    if (this.lifecycle.signal.aborted) this.lifecycle = new AbortController();
    this.watchlist.load();
    try {
      this.historyItems = watchHistory.load(localStorage);
    } catch {
      // Some WebViews deny access to the storage object itself.
      this.historyItems = [];
    }
    this.api<{ token: string }>('session', null, (error) => {
      if (this.unmountSignal.aborted) return;
      if (error) {
        runInAction(() => {
          this.startupError = error.message;
        });
        return;
      }
      this.api<Config>('config', null, (error, config) => {
        if (this.unmountSignal.aborted) return;
        runInAction(() => {
          if (error) {
            this.startupError = error.message;
            return;
          }
          this.config = config;
          this.audio.native = !!config.webosAudio;
          this.persistHistory();
          this.startupPending = false;
          const view = this.requestedStartView || this.view || 'home';
          this.requestedStartView = null;
          this.change(view);
          this.health();
        });
      });
    });
  }
  dispose() {
    this.lifecycle.abort();
    this.healthEpoch++;
    clearTimeout(this.toastTimer);
    clearTimeout(this.healthTimer);
  }
  api<T>(
    route: string,
    body: object | null,
    done: (error: Error | null, data: T) => void,
  ) {
    this.client.request(route, body, done);
  }
  get title() {
    return (
      this.pageTitle ||
      (this.view === 'details' && this.detailItem?.type === 'tv'
        ? 'О сериале'
        : this.view
          ? titles[this.view]
          : 'VolKino')
    );
  }
  get menuView() {
    if (
      this.view === 'online' ||
      (this.view === 'files' && this.filesOrigin === 'online')
    )
      return this.onlineSession?.origin === 'details'
        ? this.detailOrigin
        : 'search';
    if (
      this.view === 'files' &&
      this.filesOrigin &&
      this.filesOrigin !== 'filmix-search'
    )
      return this.filesOrigin === 'details'
        ? this.detailOrigin
        : this.filesOrigin;
    if (this.view === 'details') return this.detailOrigin;
    if (
      this.view === 'filmix-search' ||
      (this.view === 'files' && this.source === 'filmix')
    )
      return this.filmixOrigin === 'latest'
        ? 'latest'
        : this.filmixOrigin === 'details' ||
            this.filmixOrigin === 'direct-details'
          ? this.detailOrigin
          : 'search';
    return this.view;
  }
  change(view: View) {
    // Routing must not leave a player writing progress against the next page's data.
    if (this.player?.playing) this.player.stop();
    this.routeRevision++;
    this.navigation?.close(false);
    this.view = view;
    this.pageTitle = '';
    this.afterRender(() => {
      const main = document.getElementById('main');
      if (main) main.scrollTop = 0;
    });
  }
  navigate(view: View) {
    this.shuffleItems = null;
    this.onlineSession = undefined;
    this.onlineReturn = false;
    this.searchFromDetail = false;
    if (view === 'search') {
      this.state.query = '';
      this.state.results = [];
      this.state.searchStatus = null;
    }
    if (this.startupPending) {
      this.requestedStartView = view;
      return;
    }
    this.change(view);
  }
  focusFirst() {
    document
      .getElementById('content')
      ?.querySelector<HTMLElement>('input,button,select')
      ?.focus();
  }
  toast(message: string) {
    this.toastText = message;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(
      action(() => {
        this.toastText = '';
      }),
      6500,
    );
  }
  historyReturn?: { filter: watchHistory.HistoryFilter; itemKey: string };
  history() {
    return this.historyItems;
  }
  replaceHistory(items: SavedHistory[]) {
    this.historyItems = watchHistory.normalize(items);
    this.persistHistory();
  }
  saveHistory(item: SavedHistory) {
    this.historyItems = watchHistory.upsert(this.historyItems, item);
    this.persistHistory();
  }
  private persistHistory() {
    try {
      this.historyItems = watchHistory.save(localStorage, this.historyItems);
    } catch {
      if (!this.historyWarning) {
        this.historyWarning = true;
        this.toast(
          'Не удалось сохранить историю на телевизоре: хранилище недоступно или заполнено',
        );
      }
    }
  }
  watchedFile(file: MediaFile) {
    const key = watchHistory.key({
      source: this.source,
      online: this.onlineRef,
      hash: this.hash,
      filmixId: this.filmixId,
      fileId: file.id,
    });
    const saved = this.historyItems.find(
      (item) => watchHistory.key(item) === key,
    );
    // Older entries may only contain a position, without a completion flag.
    return saved && !saved.completed && watchHistory.progress(saved) === 100
      ? { ...saved, completed: true }
      : saved;
  }
  fileProgress(file: MediaFile) {
    return watchHistory.progress(this.watchedFile(file));
  }
  fileWatchLabel(file: MediaFile, current = false) {
    const item = this.watchedFile(file);
    const percent = watchHistory.progress(item);
    if (percent === 100) return '✓ Просмотрено';
    if (percent > 0)
      return 'В процессе · ' + (percent < 1 ? '<1' : Math.floor(percent)) + '%';
    if (item && item.position > 0) return 'В процессе';
    return current ? 'Начало просмотра' : 'Не смотрели';
  }
  search() {
    this.navigate('search');
  }
  toggleWatchlist(item: CatalogItem) {
    const error = this.watchlist.toggle(item);
    if (error) this.toast(error);
  }
  pickTitle(origin: DetailOrigin, items: CatalogItem[]) {
    const item = this.shuffles[origin].pick(items);
    if (!item) return;
    this.detailOrigin = origin;
    this.shuffleItems = items;
    this.openDetails(item);
  }
  get otherTitles() {
    if (!this.shuffleItems) return [];
    const items =
      this.detailOrigin === 'watchlist'
        ? this.shuffleItems.filter((item) => this.watchlist.ids.has(item.id))
        : this.shuffleItems;
    return items.some((item) => item.id !== this.detailItem?.id) ? items : [];
  }
  restoreShuffleFocus() {
    if (!this.shuffleItems || this.view !== this.detailOrigin) return false;
    this.shuffleItems = null;
    const button = document.getElementById('pick-title');
    button?.focus();
    return !!button;
  }
  openItem(item: CatalogItem, origin: DetailOrigin) {
    this.shuffleItems = null;
    this.detailOrigin = origin;
    if (origin === 'home') {
      this.state.homeScroll = document.getElementById('main')?.scrollTop || 0;
      this.state.lastHomeId = item.id;
    }
    this.openDetails(item);
  }
  openDetails(item: CatalogItem) {
    this.detailItem = item;
    this.searchFromDetail = true;
    this.state.query = preferredTitle(item);
    this.state.results = [];
    this.state.searchStatus = null;
    this.detailScroll = 0;
    this.detailTorrentIndex = 0;
    this.detailsNeedsLoad = true;
    this.change('details');
  }
  openSearch(result: SearchResult) {
    this.searchFromDetail = false;
    this.openTorrentLink(result.magnet, result.title);
  }
  openTorrent(torrent: ServerTorrent) {
    this.openTorrentLink(
      'magnet:?xt=urn:btih:' + torrent.hash,
      torrent.title || torrent.name || torrent.hash,
    );
  }
  returnToResults() {
    if (this.view === 'files' && this.filesOrigin) {
      this.change(this.filesOrigin);
      return;
    }
    if (this.source === 'filmix') {
      if (this.filmixOrigin === 'latest') {
        this.source = 'torrent';
        this.change('latest');
      } else if (this.filmixOrigin === 'direct-details') this.change('details');
      else this.change('filmix-search');
    } else
      this.change(
        this.searchFromDetail && this.detailItem ? 'details' : 'search',
      );
  }
  openOnline(query: string, original?: string) {
    const origin = this.view === 'details' ? 'details' : 'search';
    const alias = onlineTitle(original);
    if (origin === 'details')
      this.detailScroll = document.getElementById('main')?.scrollTop || 0;
    this.onlineSession = {
      origin,
      query: onlineTitle(query) || alias,
      original: alias,
      filter: 'all',
      pages: {},
    };
    this.change('online');
  }
  leaveOnline() {
    const origin = this.onlineSession?.origin || 'search';
    this.onlineSession = undefined;
    this.onlineReturn = true;
    this.change(origin);
  }
  restoreOnlineFocus(root: HTMLElement) {
    if (!this.onlineReturn) return false;
    this.onlineReturn = false;
    const button = root.querySelector<HTMLButtonElement>('#open-online');
    button?.focus();
    return !!button;
  }
  openOnlineFiles(online: OnlineRef, title: string, resume?: HistoryItem) {
    if (this.view !== 'files') this.filesOrigin = this.view;
    this.source = 'online';
    this.onlineRef = online;
    this.filesRequest = { source: 'online', online, title, resume };
    this.change('files');
  }
  filmixSearch(query: string, context: CatalogItem | null = null) {
    this.filmixContext = context;
    query = query.trim();
    if (query.length < 2) {
      this.toast('Введите хотя бы два символа');
      return;
    }
    if (this.view !== 'filmix-search' && this.view !== 'files')
      this.filmixOrigin = this.view === 'details' ? 'details' : 'search';
    this.filmixQuery = query;
    this.filmixResults = null;
    this.change('filmix-search');
  }
  leaveFilmix() {
    this.source = 'torrent';
    if (this.filmixOrigin === 'details' && this.detailItem)
      this.returnToResults();
    else this.change('search');
  }
  openFilmix(id: number, title: string, resume?: HistoryItem) {
    if (this.view !== 'files') this.filesOrigin = this.view;
    if (this.view === 'details') this.filmixOrigin = 'direct-details';
    if (this.view === 'latest') {
      this.filmixOrigin = 'latest';
      this.searchFromDetail = false;
    }
    this.source = 'filmix';
    this.filesRequest = {
      source: 'filmix',
      id: Number(id),
      title: title || 'Filmix',
      resume,
    };
    this.change('files');
  }
  playDownload(item: DownloadItem) {
    if (item.state !== 'ready') return;
    this.player?.stop();
    const identity = item.identity;
    this.source = identity.source === 'filmix' ? 'filmix' : 'torrent';
    this.hash = identity.hash;
    this.filmixId = identity.filmixId || 0;
    this.torrent = { title: identity.torrentTitle };
    this.originalLink = identity.link;
    const file = {
      id: identity.fileId,
      path: identity.fileName,
      episodeLabel: savedEpisodeLabel(identity),
      length: item.total,
    };
    this.files = [file];
    const previous = this.watchedFile(file);
    this.player?.play(
      file,
      previous && !previous.completed ? previous.position : 0,
      item,
    );
  }
  resume(item: HistoryItem) {
    if (item.downloadId) {
      this.api<{ items: DownloadItem[] }>('downloads', null, (error, data) => {
        const saved =
          !error &&
          data.items.find(
            (entry) => entry.id === item.downloadId && entry.state === 'ready',
          );
        if (saved) this.playDownload(saved);
        else
          this.toast(
            error?.message ||
              'Скачанное видео удалено. Откройте его заново через поиск.',
          );
      });
      return;
    }
    if (item.source === 'online' && item.online)
      this.openOnlineFiles(item.online, item.torrentTitle, item);
    else if (item.source === 'filmix') {
      this.filmixOrigin = 'search';
      this.openFilmix(item.filmixId!, item.torrentTitle, item);
    } else this.openTorrentLink(item.link, item.torrentTitle, item);
  }
  openTorrentLink(link: string, title: string, resume?: HistoryItem) {
    if (this.view !== 'files') this.filesOrigin = this.view;
    this.source = 'torrent';
    this.filesRequest = { source: 'torrent', link, title, resume };
    this.change('files');
  }
  health(show = false) {
    clearTimeout(this.healthTimer);
    const epoch = ++this.healthEpoch;
    if (this.config.torrserverMode !== 'local' && !this.config.torrserverUrl) {
      runInAction(() => {
        this.connected = null;
        this.connection = 'Онлайн-просмотр';
      });
      return;
    }
    this.api<{ version: string }>('health', null, (error, data) => {
      if (epoch !== this.healthEpoch || this.unmountSignal.aborted) return;
      runInAction(() => {
        this.connected = !error;
        this.connection = error
          ? 'TorrServer недоступен · переподключаемся…'
          : data.version;
        if (show)
          this.toast(
            error ? error.message : 'Соединение работает: ' + data.version,
          );
      });
      this.healthTimer = setTimeout(() => this.health(), 5000);
    });
  }
  back() {
    if (this.view === 'filmix-search') this.leaveFilmix();
    else if (this.view === 'online') this.leaveOnline();
    else if (this.view === 'details') this.change(this.detailOrigin);
    else if (this.view === 'files') this.returnToResults();
    else if (this.view !== 'home') this.change('home');
    else if (document.activeElement !== document.getElementById('nav-home'))
      document.getElementById('nav-home')?.focus();
    else window.PalmSystem?.platformBack();
  }
  time(n: number) {
    n = Math.max(0, Math.floor(n || 0));
    const h = Math.floor(n / 3600),
      m = Math.floor(n / 60) % 60,
      s = n % 60;
    return (
      (h ? h + ':' + String(m).padStart(2, '0') : m) +
      ':' +
      String(s).padStart(2, '0')
    );
  }
  bytes(value: number | string | undefined) {
    if (typeof value === 'string' && !/^\d+$/.test(value)) return value;
    const n = Number(value || 0);
    if (!n) return '—';
    const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024)));
    return (
      (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) +
      ' ' +
      ['Б', 'КиБ', 'МиБ', 'ГиБ', 'ТиБ'][i]
    );
  }
  sizeNumber(value: number | string) {
    if (typeof value === 'number') return value;
    const m = String(value)
      .replace(',', '.')
      .match(/([\d.]+)\s*(TB|GB|MB|KB|ТБ|ГБ|МБ|КБ|ТиБ|ГиБ|МиБ|КиБ)/i);
    if (!m) return Number(value) || 0;
    const unit = m[2].toUpperCase();
    return (
      Number(m[1]) *
      Math.pow(
        1024,
        /^(T|Т)/.test(unit)
          ? 4
          : /^(G|Г)/.test(unit)
            ? 3
            : /^(M|М)/.test(unit)
              ? 2
              : 1,
      )
    );
  }
}

declare global {
  interface Window {
    PalmSystem?: { platformBack(): void };
  }
}
