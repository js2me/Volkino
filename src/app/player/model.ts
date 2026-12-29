import { action, makeObservable, observable } from 'mobx';
import type { ViewModelParams } from 'mobx-view-model';
import { VM } from '../../shared/lib/mobx';
import { create, pointerTime } from '../services/seek';
import type {
  MediaFile,
  DownloadItem,
  NativePlayback,
  SavedHistory,
} from '../services/types';
import { key as historyKey } from '../services/history';
import { nextEpisode } from '../services/episode';
import { providerNames, qualityFor } from '../services/online';
import { audioProcessor } from '../audio/processor';
import { audioFixNames, type AudioFixMode } from '../audio/graph';
import { applyRate, savedRate, SleepTimer } from './playback-settings';
import {
  findTrack,
  trackChoice,
  trackScope,
  TrackPreferenceStore,
  type TrackPreferences,
} from './track-preferences';

interface AudioTrack {
  enabled: boolean;
  label: string;
  language: string;
}
export interface TrackOption {
  id: number;
  label: string;
  disabled?: boolean;
}
type TrackVideo = HTMLVideoElement & {
  audioTracks?: ArrayLike<AudioTrack> & EventTarget;
  mediaId?: string;
};
interface NativeSubtitles {
  mediaId: string;
  tracks: {
    index: number;
    label: string;
    language?: string;
    renderable?: boolean;
  }[];
  renderer?: 'app' | 'native';
  enabled: boolean | null;
  selected: number | null;
}
const NO_TRACK = -2;
const SUBTITLES_OFF = -1;
const fitModes = [
  { id: 'original', label: 'Исходные пропорции' },
  { id: 'cover', label: 'Заполнить с обрезкой' },
  { id: 'stretch', label: 'Растянуть на весь экран' },
  { id: 'zoom', label: 'Увеличить на 33%' },
] as const;
const unavailableTrack: TrackOption = {
  id: NO_TRACK,
  label: 'Нет доступных дорожек',
  disabled: true,
};
interface Playback {
  file: MediaFile;
  download?: DownloadItem;
  identity: Omit<
    SavedHistory,
    'position' | 'duration' | 'updated' | 'completed'
  >;
  started: number;
  lastSave: number;
  failed?: boolean;
  pausedByTimer?: boolean;
  nativeToken?: string;
  nativeSleepUntil: number;
  nativePlayback?: { currentTime: number; duration: number };
  webosFit?: {
    mediaId: string;
    key?: string;
    busy?: boolean;
    failed?: boolean;
  };
  trackScope: string;
  tracks: TrackPreferences;
}

export class PlayerVM extends VM {
  video!: TrackVideo;
  playing: Playback | null = null;
  visible = false;
  overlay = false;
  optionsOpen = false;
  episodesOpen = false;
  episodeFiles: MediaFile[] = [];
  episodeIndex = 0;
  status = '';
  audioStatus = '';
  backVisible = true;
  paused = true;
  position = 0;
  duration = 0;
  rate = savedRate();
  readonly sleepTimer = new SleepTimer(() => this.pauseForSleep());
  fitIndex = 0;
  audioOptions = [unavailableTrack];
  audioSelection = NO_TRACK;
  audioDisabled = true;
  subtitleOptions = [unavailableTrack];
  subtitleSelection = NO_TRACK;
  subtitleDisabled = true;
  subtitleText = '';
  private subtitleCues: { start: number; end: number; text: string }[] = [];
  private subtitleTimer?: ReturnType<typeof setInterval>;
  private subtitleCueBusy = false;
  private subtitlePollAt = 0;
  private subtitleEpoch = 0;
  private nativeSubtitles: NativeSubtitles | null = null;
  private subtitleBusy = false;
  private nativeSubtitleRestore?: { mediaId: string; index: number };
  private trackPreferences = new TrackPreferenceStore();
  private applyingTracks = false;
  private failedAudioRestore?: AudioTrack;
  private failedSubtitleRestore?: TextTrack;
  audioFixMode: AudioFixMode = 'off';
  resume = 0;
  private returnFocus: HTMLElement | null = null;
  private seekControl!: ReturnType<typeof create>;
  private timelineTimer?: ReturnType<typeof setInterval>;
  private overlayTimer?: ReturnType<typeof setTimeout>;
  private playerTimer?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private startTimer?: ReturnType<typeof setTimeout>;
  private fitTimer?: ReturnType<typeof setTimeout>;
  private enterHeld = false;
  private drag: { id: number; position: number } | null = null;
  private suppressClickUntil = 0;
  private touchMouseUntil = 0;
  private pointer: { x: number; y: number } | null = null;
  private listeners: (() => void)[] = [];
  get step() {
    const value = this.globals.config.seekStep;
    return typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= 3600
      ? value
      : 30;
  }
  get title() {
    return this.playing ? this.episodeTitle(this.playing.file) : '';
  }
  episodeTitle(file: MediaFile) {
    if (!this.playing?.identity.source && file.episodeLabel)
      return file.episodeLabel;
    return file.path.split(/[\\/]/).pop() || '';
  }
  private get pauseLabel() {
    return this.playing?.pausedByTimer ? 'Пауза по таймеру сна' : 'Пауза';
  }
  get fitLabel() {
    return fitModes[this.fitIndex].label;
  }
  constructor(params: ViewModelParams) {
    super(params);
    this.globals.player = this;
    makeObservable<this, 'startVideo' | 'recoverAudio' | 'nativeSubtitles'>(
      this,
      {
        startVideo: action.bound,
        recoverAudio: action.bound,
        playing: observable.ref,
        visible: observable,
        overlay: observable,
        optionsOpen: observable,
        episodesOpen: observable,
        episodeFiles: observable.ref,
        episodeIndex: observable,
        status: observable,
        audioStatus: observable,
        backVisible: observable,
        paused: observable,
        position: observable,
        duration: observable,
        rate: observable,
        chooseRate: action.bound,
        fitIndex: observable,
        audioOptions: observable.ref,
        audioSelection: observable,
        audioDisabled: observable,
        subtitleOptions: observable.ref,
        subtitleSelection: observable,
        subtitleDisabled: observable,
        subtitleText: observable,
        nativeSubtitles: observable.ref,
        audioFixMode: observable,
        play: action.bound,
        stop: action.bound,
        toggle: action.bound,
        showOverlay: action.bound,
        hideOverlay: action.bound,
        openOptions: action.bound,
        closeOptions: action.bound,
        openEpisodes: action.bound,
        closeEpisodes: action.bound,
        selectEpisode: action.bound,
        cycleFit: action.bound,
        audioTrack: action.bound,
        chooseAudioTrack: action.bound,
        subtitleTrack: action.bound,
        cycleAudioFix: action.bound,
        onMedia: action.bound,
        onPointer: action.bound,
        onVideoClick: action.bound,
        onMouseMove: action.bound,
        keyDown: action.bound,
        keyUp: action.bound,
        updateOptions: action.bound,
        renderPosition: action.bound,
        nativePlayback: action.bound,
      },
    );
  }
  private listen(target: EventTarget, type: string, handler: EventListener) {
    target.addEventListener(type, handler);
    this.listeners.push(() => target.removeEventListener(type, handler));
  }
  protected didMount() {
    this.afterRender(() => {
      this.bindVideo();
      this.updateOptions();
      this.listen(document, 'keydown', this.keyDown as EventListener);
      this.listen(document, 'keyup', this.keyUp as EventListener);
      this.listen(window, 'blur', () => {
        this.enterHeld = false;
        this.cancelDrag();
      });
      this.listen(document, 'volkino-pause', () => this.pauseAndSave());
      this.listen(document, 'visibilitychange', () => {
        if (document.hidden) this.pauseAndSave();
        else this.refreshVideoFit();
      });
      this.listen(window, 'beforeunload', () => this.saveHistory());
      this.listen(window, 'resize', () => this.applyFit());
      window.TWAndroidKey = (code, down, repeat) => {
        if (code === 13 && document.activeElement?.tagName === 'INPUT')
          return false;
        const event = new KeyboardEvent(down ? 'keydown' : 'keyup', {
          bubbles: true,
          cancelable: true,
          keyCode: code,
          repeat: !!repeat,
        });
        document.dispatchEvent(event);
        return true;
      };
      window.TWAndroidBack = () => {
        if (
          !this.playing &&
          !this.globals.navigation?.isOpen &&
          this.globals.view === 'home' &&
          document.activeElement === document.getElementById('nav-home')
        )
          return false;
        window.TWAndroidKey!(27, true, false);
        return true;
      };
      window.TWAndroidPlayback = this.nativePlayback;
    });
  }
  protected willUnmount() {
    this.stop();
    this.listeners.forEach((dispose) => dispose());
    this.listeners = [];
    delete window.TWAndroidKey;
    delete window.TWAndroidBack;
    delete window.TWAndroidPlayback;
    this.globals.player = undefined;
  }
  private bindVideo() {
    this.seekControl = create(this.video, {
      onPreview: action((position) => {
        this.renderPosition(position);
        this.status = 'Перемотка к ' + this.globals.time(position) + '…';
        this.showOverlay();
      }),
      onStart: action((position) => {
        this.status =
          'Перемотка к ' +
          this.globals.time(position) +
          (this.globals.source === 'online'
            ? ' · ждём данные от ' + this.onlineName + '…'
            : this.globals.source === 'filmix'
              ? ' · ждём данные Filmix…'
              : ' · ждём данные от TorrServer…');
        this.backVisible = true;
        this.showOverlay();
      }),
      onDone: action(() => {
        if (this.playing) {
          this.status = this.video.paused ? this.pauseLabel : '';
          this.backVisible = false;
          this.showOverlay();
        }
      }),
      onError: action((message) => {
        if (this.playing) {
          this.status = message;
          this.backVisible = true;
          this.showOverlay();
        }
      }),
    });
    const video = this.video;
    for (const type of [
      'seeked',
      'seeking',
      'loadedmetadata',
      'loadeddata',
      'resize',
      'playing',
      'waiting',
      'canplay',
      'pause',
      'ended',
      'error',
      'timeupdate',
    ])
      video.addEventListener(type, () => this.onMedia(type));
    if (video.textTracks?.addEventListener)
      for (const type of ['addtrack', 'removetrack', 'change'])
        video.textTracks.addEventListener(type, this.updateOptions);
    if (video.audioTracks?.addEventListener)
      for (const type of ['addtrack', 'removetrack', 'change'])
        video.audioTracks.addEventListener(type, this.updateOptions);
  }
  private get onlineName() {
    const ref = this.playing?.identity.online;
    return ref ? providerNames[ref.provider] : 'источника';
  }
  play(
    file: MediaFile,
    resume = 0,
    download?: DownloadItem,
    nativeSleepUntil = 0,
  ) {
    if (!this.seekControl) return;
    this.cancelDrag();
    this.stopSubtitleOverlay();
    this.nativeSubtitles = null;
    this.nativeSubtitleRestore = undefined;
    this.failedAudioRestore = this.failedSubtitleRestore = undefined;
    this.subtitleBusy = false;
    this.closeOptions();
    if (this.playing) this.saveHistory();
    else this.returnFocus = document.activeElement as HTMLElement;
    clearTimeout(this.playerTimer);
    clearTimeout(this.deadline);
    clearTimeout(this.overlayTimer);
    clearTimeout(this.startTimer);
    clearTimeout(this.fitTimer);
    this.seekControl.cancel();
    this.playing = null;
    this.resetAudio();
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.episodesOpen = false;
    this.playing = {
      file,
      download,
      nativeSleepUntil,
      started: Date.now(),
      lastSave: 0,
      trackScope: '',
      tracks: {},
      identity: {
        downloadId: undefined,
        ...(this.globals.source !== 'torrent' && {
          isSeries: !!this.globals.seriesFiles,
        }),
        ...(this.globals.playbackPoster && {
          poster: this.globals.playbackPoster,
        }),
        hash: this.globals.source === 'torrent' ? this.globals.hash : '',
        fileId: file.id,
        fileName: file.path,
        title: file.path.split('/').pop() || '',
        torrentTitle:
          this.globals.torrent?.title || this.globals.torrent?.name || '',
        link:
          this.globals.originalLink ||
          'magnet:?xt=urn:btih:' + this.globals.hash,
        ...(this.globals.source === 'online'
          ? {
              source: 'online' as const,
              online: this.globals.onlineRef,
              season: file.season,
              quality: this.globals.onlineQuality,
            }
          : this.globals.source === 'filmix'
            ? {
                source: 'filmix' as const,
                filmixId: this.globals.filmixId,
                voice: file.voice,
                season: file.season,
                quality: this.globals.filmixQuality,
              }
            : {}),
      },
    };
    const current = this.playing;
    if (download)
      current.identity = { ...download.identity, downloadId: download.id };
    if (!current.identity.source && file.episodeLabel)
      current.identity.episodeLabel = file.episodeLabel;
    current.trackScope = trackScope(current.identity);
    current.tracks = this.trackPreferences.read(current.trackScope);
    this.resume = resume;
    this.visible = true;
    this.status = download
      ? 'Открываем скачанное видео…'
      : this.globals.source === 'online'
        ? 'Загружаем видео · ' + this.onlineName + '…'
        : this.globals.source === 'filmix'
          ? 'Загружаем видео Filmix…'
          : 'Буферизация · получаем данные от TorrServer…';
    this.backVisible = true;
    this.audioStatus = '';
    this.audioFixMode = this.globals.config.audioFix || 'off';
    this.renderPosition(resume);
    this.showOverlay();
    this.saveHistory(true);
    this.afterRender((root) =>
      root.querySelector<HTMLElement>('#player-back')?.focus(),
    );
    if (!window.TWNativePlayer) this.attachAudio(current);
    if (!download && !current.identity.source)
      this.globals.api(
        'preload',
        { hash: current.identity.hash, index: file.id },
        action((error) => {
          if (this.playing === current && error && !current.pausedByTimer)
            this.status =
              'Предзагрузка: ' + error.message + ' · пробуем открыть поток';
        }),
      );
    this.startTimer = setTimeout(() => {
      if (this.playing !== current) return;
      if (download) {
        this.startVideo(current, download.url);
        return;
      }
      if (current.identity.source) {
        const online = current.identity.online;
        const levels = file.qualities || [];
        const quality = online
          ? qualityFor(file, current.identity.quality || 0)
          : levels.find((q) => q <= (current.identity.quality || 0)) ||
            levels[0];
        if (!online) current.identity.quality = quality;
        this.globals.api<{ url: string }>(
          online ? 'online/play' : 'filmix/play',
          online
            ? { ...online, fileId: file.id, quality }
            : {
                id: current.identity.filmixId,
                fileId: file.id,
                voice: file.voice,
                quality,
              },
          action((error, data) => {
            if (this.playing !== current || current.failed) return;
            if (error) {
              clearTimeout(this.deadline);
              current.failed = true;
              this.status = error.message;
              this.showOverlay();
              return;
            }
            this.startVideo(current, data.url);
          }),
        );
      } else
        this.startVideo(
          current,
          '/stream?hash=' +
            encodeURIComponent(current.identity.hash) +
            '&index=' +
            file.id,
        );
    }, 100);
    this.deadline = setTimeout(() => {
      if (this.playing !== current || this.video.readyState >= 3) return;
      clearTimeout(this.playerTimer);
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      current.failed = true;
      this.status = current.download
        ? 'Не удалось открыть скачанное видео. Проверьте файл или скачайте его заново.'
        : current.identity.online
          ? this.onlineName +
            ' не отвечает. Попробуйте другое качество или источник.'
          : current.identity.source === 'filmix'
            ? 'Не удалось начать просмотр Filmix за 60 секунд. Проверьте доступность видео и выберите другое качество.'
            : 'Не удалось начать просмотр за 60 секунд. Проверьте сидов и выберите другую раздачу; её видео или аудио также могут не поддерживаться телевизором.';
      this.showOverlay();
    }, 60000);
    if (!download && !current.identity.source) this.poll(current);
  }
  private startVideo(current: Playback, url: string) {
    if (this.playing !== current) return;
    if (window.TWNativePlayer) {
      clearTimeout(this.deadline);
      clearTimeout(this.playerTimer);
      current.nativeToken = current.started + ':' + current.file.id;
      current.nativePlayback = { currentTime: this.resume, duration: 0 };
      const episodes = this.globals.files
        .filter((file) => this.folder(file) === this.folder(current.file))
        .map((file) => ({
          id: file.id,
          title: this.episodeTitle(file),
          current: file.id === current.file.id,
        }));
      try {
        window.TWNativePlayer.play(
          url,
          this.title,
          this.resume,
          this.step,
          current.nativeToken,
          JSON.stringify(episodes),
          current.trackScope,
          current.nativeSleepUntil,
        );
      } catch (error) {
        this.stop();
        this.globals.toast(
          'Не удалось открыть Android-плеер: ' + (error as Error).message,
        );
      }
      return;
    }
    this.video.src = url;
    this.video.load();
    if (current.pausedByTimer) return;
    this.video.play()?.catch(
      action((error) => {
        if (this.playing === current && !current.pausedByTimer) {
          this.status = 'Не удалось начать просмотр: ' + error.message;
          this.showOverlay();
        }
      }),
    );
  }
  nativePlayback(result: NativePlayback) {
    const current = this.playing;
    if (!current || current.nativeToken !== result.token) return;
    current.nativePlayback = {
      currentTime: result.position,
      duration: result.duration,
    };
    this.saveHistory(false, result.completed);
    if (result.closed) {
      const next = this.globals.files.find(
        (file) => file.id === result.nextFileId,
      );
      this.stop();
      if (result.error) this.globals.toast(result.error);
      if (next) this.selectFile(next, result.sleepUntil);
    }
  }
  private poll(current: Playback) {
    this.playerTimer = setTimeout(() => {
      if (
        this.playing !== current ||
        current.failed ||
        this.video.readyState >= 3
      )
        return;
      this.globals.api<{ torrent: import('../services/types').Torrent }>(
        'status?hash=' + encodeURIComponent(current.identity.hash),
        null,
        action((error, data) => {
          if (
            this.playing !== current ||
            current.failed ||
            current.pausedByTimer ||
            this.video.readyState >= 3
          )
            return;
          if (!error) {
            const t = data.torrent,
              p = t.preload_size
                ? Math.min(
                    100,
                    Math.floor(
                      (100 * (t.preloaded_bytes || 0)) / t.preload_size,
                    ),
                  )
                : 0;
            this.status =
              'Подготовка: ' +
              p +
              '% · ' +
              this.globals.bytes(t.download_speed) +
              '/с · сиды ' +
              (t.connected_seeders || 0) +
              ' · ' +
              Math.floor((Date.now() - current.started) / 1000) +
              ' сек. BACK — вернуться к файлам';
          }
          this.poll(current);
        }),
      );
    }, 2000);
  }
  private resetAudio() {
    if (!audioProcessor.reset()) return;
    this.seekControl.cancel();
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    // A MediaElementSource cannot be detached. Recreate the video before reusing native audio.
    const previous = this.video,
      fresh = previous.cloneNode(false) as TrackVideo;
    fresh.muted = previous.muted;
    fresh.volume = previous.volume;
    previous.replaceWith(fresh);
    this.video = fresh;
    this.stopSubtitleOverlay();
    this.nativeSubtitles = null;
    this.nativeSubtitleRestore = undefined;
    this.subtitleBusy = false;
    this.bindVideo();
  }
  private recoverAudio(current: Playback, message: string) {
    if (this.playing !== current) return;
    const url = this.video.currentSrc || this.video.getAttribute('src'),
      position =
        this.video.currentTime > 0 ? this.video.currentTime : this.resume,
      paused = this.video.paused;
    this.resetAudio();
    this.resume = position || 0;
    this.audioFixMode = 'off';
    this.audioStatus = 'Оригинальный звук · автофикс недоступен';
    this.globals.toast(message + '. Продолжаем с оригинальным звуком.');
    if (url) {
      this.video.src = url;
      this.video.load();
      if (!paused)
        this.video.play()?.catch(() => {
          if (this.playing === current) {
            this.status = 'Нажмите OK, чтобы продолжить';
            this.showOverlay();
          }
        });
    }
  }
  private attachAudio(current: Playback) {
    audioProcessor.attach(
      this.video,
      this.audioFixMode,
      action((active, message) => {
        if (this.playing !== current) return;
        if (active) this.audioStatus = message;
        else this.recoverAudio(current, message);
      }),
    );
  }
  get audioFixLabel() {
    return audioFixNames[this.audioFixMode];
  }
  get audioFixSupported() {
    return audioProcessor.supported && !window.TWNativePlayer;
  }
  cycleAudioFix() {
    const current = this.playing;
    if (!current || !this.audioFixSupported) return;
    const modes: AudioFixMode[] = ['off', 'moderate', 'night'];
    const next = modes[(modes.indexOf(this.audioFixMode) + 1) % modes.length];
    const url = this.video.currentSrc || this.video.getAttribute('src');
    const position = this.video.currentTime || this.resume;
    const paused = this.video.paused;
    const previous = this.video;
    this.resetAudio();
    const replaced = previous !== this.video;
    this.audioFixMode = next;
    this.audioStatus = '';
    if (replaced && url) {
      this.resume = position || 0;
      this.video.src = url;
      this.video.load();
    }
    this.attachAudio(current);
    if (replaced && url && !paused)
      this.video.play()?.catch(() => {
        if (this.playing === current) {
          this.status = 'Нажмите OK, чтобы продолжить';
          this.showOverlay();
        }
      });
  }
  stop() {
    this.sleepTimer.set(0);
    this.stopSubtitleOverlay();
    this.cancelDrag();
    this.closeOptions();
    this.saveHistory();
    this.seekControl?.cancel();
    this.playing = null;
    this.episodesOpen = false;
    this.overlay = false;
    this.stopTimelineTimer();
    this.visible = false;
    clearTimeout(this.overlayTimer);
    clearTimeout(this.playerTimer);
    clearTimeout(this.deadline);
    clearTimeout(this.startTimer);
    clearTimeout(this.fitTimer);
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      this.resetAudio();
    }
    this.audioStatus = '';
    if (this.returnFocus?.isConnected) this.returnFocus.focus();
    else this.globals.focusFirst();
  }
  selectFile(file: MediaFile, nativeSleepUntil = 0) {
    const previous = this.globals.watchedFile(file);
    this.play(
      file,
      previous && !previous.completed ? previous.position : 0,
      undefined,
      nativeSleepUntil,
    );
  }
  saveHistory(opening = false, completed = false) {
    const current = this.playing;
    if (!current) return;
    const previous = this.globals
        .history()
        .find((item) => historyKey(item) === historyKey(current.identity)),
      playback = current.nativePlayback || this.video;
    const position =
      opening ||
      !Number.isFinite(playback.currentTime) ||
      playback.currentTime < 0.1
        ? previous?.position || this.resume || 0
        : playback.currentTime;
    const duration =
      !opening && Number.isFinite(playback.duration) && playback.duration > 0
        ? playback.duration
        : previous?.duration || 0;
    const entry: SavedHistory = {
      ...current.identity,
      position,
      duration,
      completed:
        completed ||
        !!previous?.completed ||
        (!opening && duration > 0 && position / duration >= 0.95),
      updated: Date.now(),
    };
    if (
      entry.completed &&
      !current.download &&
      (opening || !previous?.completed)
    ) {
      const files = entry.source
        ? this.globals.seriesFiles
        : this.globals.files;
      entry.nextEpisode = files
        ? nextEpisode(entry, files, this.globals.history())
        : null;
    }
    this.globals.saveHistory(entry);
  }
  private pauseAndSave() {
    if (this.playing) {
      this.seekControl.pausedIntent(true);
      this.video.pause();
      this.saveHistory();
    }
  }
  private pauseForSleep() {
    if (!this.playing || this.playing.failed || window.TWNativePlayer) return;
    this.playing.pausedByTimer = true;
    clearTimeout(this.deadline);
    clearTimeout(this.playerTimer);
    this.pauseAndSave();
    this.paused = true;
    this.backVisible = false;
    this.status = this.pauseLabel;
    this.showOverlay();
  }
  chooseRate(rate: number) {
    if (!this.playing || window.TWNativePlayer) return;
    if (applyRate(this.video, rate, true)) this.rate = rate;
    else this.globals.toast('Устройство не поддерживает эту скорость');
  }
  showOverlay() {
    if (!this.playing) return;
    this.overlay = true;
    this.syncTimeline();
    if (!this.timelineTimer && !window.TWNativePlayer)
      this.timelineTimer = setInterval(() => this.syncTimeline(), 500);
    this.armOverlay();
  }
  private syncTimeline() {
    if (!this.playing || this.video.readyState < 1 || window.TWNativePlayer)
      return;
    this.renderPosition(
      this.drag?.position ??
        this.seekControl.target() ??
        this.video.currentTime,
    );
  }
  private stopTimelineTimer() {
    clearInterval(this.timelineTimer);
    this.timelineTimer = undefined;
  }
  private armOverlay() {
    clearTimeout(this.overlayTimer);
    this.overlayTimer = undefined;
    if (
      !this.playing ||
      !this.overlay ||
      this.optionsOpen ||
      this.video.paused ||
      this.video.readyState < 3 ||
      this.seekControl.isBusy() ||
      this.drag ||
      this.playing.failed
    )
      return;
    this.overlayTimer = setTimeout(() => {
      this.overlayTimer = undefined;
      if (
        !this.video.paused &&
        !this.seekControl.isBusy() &&
        this.video.readyState >= 3
      )
        this.hideOverlay();
    }, 5000);
  }
  hideOverlay() {
    if (this.optionsOpen) this.globals.navigation?.close(false);
    this.stopTimelineTimer();
    clearTimeout(this.overlayTimer);
    this.overlayTimer = undefined;
    this.overlay = false;
    this.episodesOpen = false;
    this.optionsOpen = false;
    if (
      this.root?.contains(document.activeElement) &&
      document.activeElement !== this.video
    )
      this.video.focus({ preventScroll: true });
  }
  private folder(file: MediaFile) {
    const path = file.path.replace(/\\/g, '/');
    return path.slice(0, path.lastIndexOf('/') + 1);
  }
  openEpisodes() {
    if (!this.playing) return;
    this.cancelDrag();
    this.closeOptions();
    this.saveHistory();
    const current = this.playing.file;
    this.episodeFiles = this.globals.files.filter(
      (file) => this.folder(file) === this.folder(current),
    );
    this.episodeIndex = Math.max(
      0,
      this.episodeFiles.findIndex((file) => file.id === current.id),
    );
    this.episodesOpen = true;
    this.afterRender(() => this.focusEpisode(this.episodeIndex));
  }
  private focusEpisode(index: number) {
    this.episodeIndex = Math.max(
      0,
      Math.min(index, this.episodeFiles.length - 1),
    );
    const card =
      this.root?.querySelectorAll<HTMLElement>('.episode-card')[
        this.episodeIndex
      ];
    card?.focus({ preventScroll: true });
    if (card) this.revealEpisode(card);
    this.showOverlay();
  }
  revealEpisode(card: HTMLElement) {
    const list = card.parentElement;
    if (!list) return;
    // Leave room for the focus ring on both edges of the strip.
    const inset =
      list.clientLeft + parseFloat(getComputedStyle(list).paddingLeft);
    const left = card.offsetLeft - inset;
    const right = card.offsetLeft + card.offsetWidth + inset - list.clientWidth;
    list.scrollLeft = Math.max(right, Math.min(left, list.scrollLeft));
  }
  selectEpisode(file: MediaFile) {
    if (file.id === this.playing?.file.id) this.closeEpisodes();
    else this.selectFile(file);
  }
  closeEpisodes() {
    this.episodesOpen = false;
    this.video?.focus({ preventScroll: true });
    this.showOverlay();
  }
  openOptions() {
    if (!this.playing) return;
    if (this.episodesOpen) this.closeEpisodes();
    this.optionsOpen = true;
    this.updateOptions();
    this.refreshNativeSubtitles();
    this.showOverlay();
    this.afterRender((root) =>
      root
        .querySelector<HTMLElement>(
          this.audioDisabled ? '#player-fit' : '#player-audio',
        )
        ?.focus(),
    );
  }
  closeOptions() {
    if (!this.optionsOpen) return;
    this.globals.navigation?.close(false);
    this.optionsOpen = false;
    this.video?.focus({ preventScroll: true });
    this.showOverlay();
  }
  cycleFit() {
    this.fitIndex = (this.fitIndex + 1) % fitModes.length;
    this.updateOptions();
  }
  private refreshVideoFit() {
    const fit = this.playing?.webosFit;
    if (!fit) return;
    // LG restores the browser's rectangle on load completion and resume.
    fit.key = undefined;
    fit.failed = false;
    this.applyFit();
  }
  private applyWebosFit(width: number, height: number) {
    const current = this.playing;
    const video = this.video;
    const { mediaId, videoWidth, videoHeight } = video;
    if (
      !current ||
      !this.globals.config.webosVideoFit ||
      window.TWNativePlayer ||
      !mediaId ||
      !width ||
      !height ||
      !videoWidth ||
      !videoHeight
    )
      return false;
    if (current.webosFit?.mediaId !== mediaId) {
      if (!this.fitIndex) return false;
      current.webosFit = { mediaId };
    }
    const fit = current.webosFit;
    if (fit.failed) return false;
    const mode = fitModes[this.fitIndex].id;
    const request = { mediaId, mode, width, height, videoWidth, videoHeight };
    const key = JSON.stringify(request);
    if (fit.busy || fit.key === key) return true;
    fit.key = key;
    clearTimeout(this.fitTimer);
    // LG Chromium can resend its own video rectangle 200 ms after layout.
    // Keep the DOM surface still and apply only the last remote selection.
    const active = () =>
      this.playing === current &&
      current.webosFit === fit &&
      this.video === video &&
      video.mediaId === mediaId;
    this.fitTimer = setTimeout(() => {
      if (!active()) return;
      fit.busy = true;
      this.globals.api('video-fit', request, (error) => {
        if (!active()) return;
        fit.busy = false;
        fit.failed = !!error && fit.key === key;
        // Pick up changes made while LG was processing the previous request.
        this.applyFit();
      });
    }, 250);
    return true;
  }
  private applyFit() {
    if (!this.video) return;
    const width = this.root?.clientWidth || 0;
    const height = this.root?.clientHeight || 0;
    const videoWidth = this.video.videoWidth;
    const videoHeight = this.video.videoHeight;
    const native = this.applyWebosFit(width, height);
    const mode = native ? 'original' : fitModes[this.fitIndex].id;
    let x = 1;
    let y = 1;
    if (mode === 'zoom') x = y = 1.33;
    else if (
      mode !== 'original' &&
      width &&
      height &&
      videoWidth &&
      videoHeight
    ) {
      // Fit the plane itself to the source aspect ratio. Scaling letterbox
      // bars can magnify rounding errors and shift a portrait video sideways.
      const ratio = videoWidth / videoHeight / (width / height);
      x = Math.max(1, ratio);
      y = Math.max(1, 1 / ratio);
    }
    // The native compositor handles both cropping and letterboxing. Keep
    // its video hole within the viewport, including during a mode change.
    const style = this.video.style;
    style.objectFit = native && this.fitIndex ? 'fill' : '';
    style.width = x === 1 ? '' : `${x * 100}%`;
    style.height = y === 1 ? '' : `${y * 100}%`;
    style.left = x === 1 ? '' : `${50 - x * 50}%`;
    style.top = y === 1 ? '' : `${50 - y * 50}%`;
    style.transform = mode === 'stretch' ? `scale(${1 / x}, ${1 / y})` : 'none';
  }
  private get subtitleTracks() {
    return Array.from(this.video?.textTracks || []).filter(
      (track) => track.kind === 'subtitles' || track.kind === 'captions',
    );
  }
  private trackName(track: AudioTrack | TextTrack, index: number) {
    return track.label || track.language || 'Дорожка ' + (index + 1);
  }
  private stopSubtitleOverlay() {
    clearInterval(this.subtitleTimer);
    this.subtitleTimer = undefined;
    this.subtitleEpoch++;
    this.subtitleCueBusy = false;
    this.subtitleCues = [];
    this.subtitleText = '';
  }
  private renderSubtitle() {
    const time = this.video.currentTime;
    this.subtitleText = this.video.seeking
      ? ''
      : this.subtitleCues
          .filter((cue) => cue.start <= time && cue.end > time)
          .map((cue) => cue.text)
          .join('\n');
  }
  private pollSubtitleCues() {
    const current = this.playing,
      state = this.nativeSubtitles;
    if (
      !current ||
      state?.renderer !== 'app' ||
      !state.enabled ||
      state.selected === null ||
      this.subtitleCueBusy
    )
      return;
    const epoch = this.subtitleEpoch;
    this.subtitleCueBusy = true;
    this.subtitlePollAt = Date.now();
    this.globals.api<{ cues: { start: number; end: number; text: string }[] }>(
      'subtitle-cues?hash=' +
        encodeURIComponent(current.identity.hash) +
        '&index=' +
        current.file.id +
        '&track=' +
        state.selected +
        '&time=' +
        (this.video.currentTime || 0),
      null,
      action((error, data) => {
        if (this.playing !== current || epoch !== this.subtitleEpoch) return;
        this.subtitleCueBusy = false;
        if (!error) this.subtitleCues = data.cues;
        this.renderSubtitle();
      }),
    );
  }
  private updateSubtitleOverlay() {
    const state = this.nativeSubtitles;
    if (state?.renderer !== 'app' || !state.enabled) {
      this.stopSubtitleOverlay();
      return;
    }
    this.stopSubtitleOverlay();
    this.pollSubtitleCues();
    this.subtitleTimer = setInterval(
      action(() => {
        this.renderSubtitle();
        if (Date.now() - this.subtitlePollAt >= 700) this.pollSubtitleCues();
      }),
      100,
    );
  }
  private refreshNativeSubtitles() {
    const current = this.playing;
    const video = this.video;
    const mediaId = video?.mediaId;
    if (
      !current ||
      !mediaId ||
      !this.globals.config.webosSubtitles ||
      this.subtitleBusy ||
      this.subtitleTracks.length
    )
      return;
    this.subtitleBusy = true;
    this.globals.api<NativeSubtitles>(
      'subtitles?mediaId=' + encodeURIComponent(mediaId),
      null,
      action((error, data) => {
        if (
          this.playing !== current ||
          this.video !== video ||
          video.mediaId !== mediaId
        )
          return;
        this.subtitleBusy = false;
        if (!error) this.nativeSubtitles = data;
        this.updateSubtitleOverlay();
        this.updateOptions();
        if (error || this.subtitleTracks.length || !data.tracks.length) return;
        const choice = current.tracks.subtitles;
        const match =
          choice && choice !== 'off'
            ? findTrack(this.nativeSubtitleMetadata(data), choice)
            : -1;
        const target = choice === 'off' ? -1 : data.tracks[match]?.index;
        const desired =
          target ?? (data.enabled === true ? data.selected : null);
        const useOverlay =
          data.renderer !== 'app' &&
          data.tracks.some((t) => t.index === desired && t.renderable);
        if (
          desired !== null &&
          (target === -1
            ? data.enabled !== false
            : useOverlay ||
              (target !== undefined &&
                (data.enabled !== true || data.selected !== target))) &&
          (this.nativeSubtitleRestore?.mediaId !== mediaId ||
            this.nativeSubtitleRestore.index !== desired)
        ) {
          this.nativeSubtitleRestore = { mediaId, index: desired };
          this.setNativeSubtitles(desired, false);
        }
      }),
    );
  }
  private nativeSubtitleMetadata(state: NativeSubtitles) {
    return state.tracks.map((track, i) => ({
      language: track.language,
      label:
        track.label === track.language || track.label === 'Дорожка ' + (i + 1)
          ? ''
          : track.label,
    }));
  }
  private setNativeSubtitles(next: number, manual: boolean) {
    const state = this.nativeSubtitles;
    const current = this.playing;
    const video = this.video;
    if (!state || !current || this.subtitleBusy) return;
    this.subtitleBusy = true;
    this.globals.api<NativeSubtitles>(
      'subtitles',
      { mediaId: state.mediaId, index: next },
      action((error, data) => {
        if (
          this.playing !== current ||
          this.video !== video ||
          video.mediaId !== state.mediaId
        )
          return;
        this.subtitleBusy = false;
        if (error) {
          this.updateOptions();
          if (manual) {
            this.globals.toast(error.message);
            this.refreshNativeSubtitles();
          }
        } else {
          this.nativeSubtitles = data;
          if (manual) {
            const index = state.tracks.findIndex(
              (track) => track.index === next,
            );
            this.saveTrackPreferences(current, {
              subtitles:
                index < 0
                  ? 'off'
                  : trackChoice(this.nativeSubtitleMetadata(state), index),
            });
          }
          this.updateSubtitleOverlay();
          this.updateOptions();
          if (manual) this.globals.toast(this.subtitleLabel);
        }
      }),
    );
  }
  get subtitleLabel() {
    const option = this.subtitleOptions.find(
      (track) => track.id === this.subtitleSelection,
    );
    return (
      'Субтитры: ' +
      (this.subtitleSelection === SUBTITLES_OFF ? 'выключены' : option?.label)
    );
  }
  subtitleTrack(next: number) {
    const playback = this.playing;
    if (!playback) return;
    const tracks = this.subtitleTracks;
    if (!tracks.length) {
      const native = this.nativeSubtitles;
      if (
        native?.tracks.length &&
        (next === SUBTITLES_OFF ||
          native.tracks.some(({ index }) => index === next))
      )
        this.setNativeSubtitles(next, true);
      return;
    }
    if (next !== SUBTITLES_OFF && !tracks[next]) return;
    if (this.selectSubtitles(tracks, next)) {
      this.failedSubtitleRestore = undefined;
      this.saveTrackPreferences(playback, {
        subtitles: next < 0 ? 'off' : trackChoice(tracks, next),
      });
      this.updateOptions();
      this.globals.toast(this.subtitleLabel);
    } else {
      this.globals.toast(
        'Устройство не поддерживает переключение этих субтитров',
      );
    }
  }
  private saveTrackPreferences(
    current: Playback,
    preferences: TrackPreferences,
  ) {
    current.tracks = { ...current.tracks, ...preferences };
    this.trackPreferences.write(current.trackScope, current.tracks);
  }
  private setTrackStates<T, V>(
    tracks: T[],
    index: number,
    on: V,
    off: V,
    read: (track: T) => V,
    write: (track: T, value: V) => void,
  ) {
    const previous = tracks.map(read);
    const desired = (i: number) => (i === index ? on : off);
    if (previous.every((value, i) => value === desired(i))) return true;
    this.applyingTracks = true;
    try {
      try {
        if (index >= 0 && read(tracks[index]) !== on) write(tracks[index], on);
        tracks.forEach((track, i) => {
          if (i !== index && read(track) !== off) write(track, off);
        });
        if (tracks.every((track, i) => read(track) === desired(i))) return true;
      } catch {
        // Some device decoders do not let the application change tracks.
      }
      tracks.forEach((track, i) => {
        try {
          if (read(track) !== previous[i]) write(track, previous[i]);
        } catch {}
      });
    } finally {
      this.applyingTracks = false;
    }
    return false;
  }
  private selectAudio(tracks: AudioTrack[], index: number) {
    return this.setTrackStates(
      tracks,
      index,
      true,
      false,
      (track) => track.enabled,
      (track, enabled) => {
        track.enabled = enabled;
      },
    );
  }
  private selectSubtitles(tracks: TextTrack[], index: number) {
    return this.setTrackStates<TextTrack, TextTrackMode>(
      tracks,
      index,
      'showing',
      'disabled',
      (track) => track.mode,
      (track, mode) => {
        track.mode = mode;
      },
    );
  }
  private restoreTracks(audio: AudioTrack[], subtitles: TextTrack[]) {
    const saved = this.playing?.tracks;
    if (!saved || this.video.readyState < 1) return;
    if (saved.audio) {
      const index = findTrack(audio, saved.audio);
      if (
        index >= 0 &&
        audio[index] !== this.failedAudioRestore &&
        !this.selectAudio(audio, index)
      )
        this.failedAudioRestore = audio[index];
    }
    const choice = saved.subtitles;
    if (choice && subtitles.length) {
      const index = choice === 'off' ? -1 : findTrack(subtitles, choice);
      const target = subtitles[Math.max(index, 0)];
      if (
        (choice === 'off' || index >= 0) &&
        target !== this.failedSubtitleRestore &&
        !this.selectSubtitles(subtitles, index)
      )
        this.failedSubtitleRestore = target;
    }
  }
  updateOptions() {
    if (this.applyingTracks) return;
    const tracks = Array.from(this.video?.audioTracks || []);
    const subtitles = this.subtitleTracks;
    this.restoreTracks(tracks, subtitles);
    const index = tracks.findIndex((track) => track.enabled);
    this.audioDisabled = tracks.length < 2;
    this.audioOptions = tracks.map((track, id) => ({
      id,
      label: this.trackName(track, id),
    }));
    this.audioSelection = index >= 0 ? index : NO_TRACK;
    if (!tracks.length) this.audioOptions = [unavailableTrack];
    else if (index < 0)
      this.audioOptions.unshift({
        id: NO_TRACK,
        label: 'Не выбрана',
        disabled: true,
      });

    const off = { id: SUBTITLES_OFF, label: 'Выключены' };
    const native = this.nativeSubtitles;
    this.subtitleDisabled = !subtitles.length && !native?.tracks.length;
    if (subtitles.length) {
      this.subtitleSelection = subtitles.findIndex((t) => t.mode === 'showing');
      this.subtitleOptions = [
        off,
        ...subtitles.map((track, id) => ({
          id,
          label: this.trackName(track, id),
        })),
      ];
    } else if (native?.tracks.length) {
      const selected = native.tracks.find(
        (track) => track.index === native.selected,
      );
      this.subtitleSelection =
        native.enabled === false
          ? SUBTITLES_OFF
          : native.enabled === true && selected
            ? selected.index
            : NO_TRACK;
      this.subtitleOptions = [
        ...(this.subtitleSelection === NO_TRACK
          ? [{ id: NO_TRACK, label: 'Авто', disabled: true }]
          : []),
        off,
        ...native.tracks.map(({ index: id, label }) => ({ id, label })),
      ];
    } else {
      this.subtitleSelection = NO_TRACK;
      this.subtitleOptions = [unavailableTrack];
    }
    this.applyFit();
    if (
      this.optionsOpen &&
      ((this.audioDisabled && document.activeElement?.id === 'player-audio') ||
        (this.subtitleDisabled &&
          document.activeElement?.id === 'player-subtitles'))
    )
      document.getElementById('player-fit')?.focus();
  }
  audioTrack() {
    const current = this.playing;
    if (!current) return;
    const tracks = Array.from(this.video.audioTracks || []);
    if (tracks.length < 2) {
      this.globals.toast(
        'Другие аудиодорожки недоступны в этом файле или на этом устройстве',
      );
      return;
    }
    const index = tracks.findIndex((track) => track.enabled);
    this.chooseAudioTrack((index + 1) % tracks.length);
  }
  chooseAudioTrack(next: number) {
    const current = this.playing;
    if (!current) return;
    const tracks = Array.from(this.video.audioTracks || []);
    if (!tracks[next]) return;
    if (this.selectAudio(tracks, next)) {
      this.failedAudioRestore = undefined;
      this.saveTrackPreferences(current, { audio: trackChoice(tracks, next) });
      this.updateOptions();
      this.globals.toast('Аудио: ' + this.trackName(tracks[next], next));
    } else {
      this.globals.toast(
        'Устройство не поддерживает переключение этой аудиодорожки',
      );
    }
  }
  toggle() {
    if (!this.playing) return;
    this.seekControl.pausedIntent(!this.video.paused);
    if (this.video.paused) {
      this.playing.pausedByTimer = false;
      this.video.play()?.catch((error) => this.globals.toast(error.message));
    } else this.video.pause();
    this.showOverlay();
  }
  seek(delta: number) {
    if (!this.seekControl.by(delta))
      this.globals.toast('Перемотка станет доступна после загрузки метаданных');
  }
  renderPosition(position: number) {
    this.position = position || 0;
    this.duration =
      Number.isFinite(this.video.duration) && this.video.duration > 0
        ? this.video.duration
        : 0;
  }
  onMedia(type: string) {
    const video = this.video;
    if (type === 'loadedmetadata' || type === 'playing') {
      // Loading a new source (including a replacement audio element) resets the rate.
      if (
        this.playing &&
        !window.TWNativePlayer &&
        !applyRate(video, this.rate)
      ) {
        this.rate = 1;
        this.globals.toast('Устройство не поддерживает сохранённую скорость');
      }
      this.refreshNativeSubtitles();
    }
    if (type === 'seeking') this.subtitleText = '';
    if (type === 'seeked') {
      this.subtitleCues = [];
      this.pollSubtitleCues();
    }
    if (type === 'timeupdate' && this.nativeSubtitles?.renderer === 'app')
      this.renderSubtitle();
    if (type === 'resize') this.applyFit();
    if (type === 'loadeddata') this.refreshVideoFit();
    if (type === 'seeked') {
      this.seekControl.update();
      this.syncTimeline();
    }
    if (type === 'loadedmetadata') {
      this.updateOptions();
      if (this.resume > 0) {
        try {
          video.currentTime = Math.min(
            this.resume,
            Math.max(0, video.duration - 0.1),
          );
        } catch {}
        this.resume = 0;
      }
    }
    if (type === 'playing') {
      if (this.playing?.pausedByTimer) {
        video.pause();
        return;
      }
      this.updateOptions();
      this.paused = false;
      clearTimeout(this.deadline);
      clearTimeout(this.playerTimer);
      this.seekControl.update();
      if (!this.seekControl.isBusy()) {
        this.status = '';
        this.backVisible = false;
      }
      this.showOverlay();
    }
    if (type === 'waiting' && this.playing && !this.playing.failed) {
      if (!this.playing.pausedByTimer && !this.seekControl.isBusy())
        this.status = this.playing.download
          ? 'Читаем скачанное видео…'
          : this.playing.identity.online
            ? 'Буферизация · ' + this.onlineName + '…'
            : this.globals.source === 'filmix'
              ? 'Буферизация · ждём данные Filmix…'
              : 'Буферизация · ждём данные от участников раздачи…';
      this.showOverlay();
    }
    if (type === 'canplay') {
      if (this.playing && !this.seekControl.isBusy())
        this.status = video.paused ? this.pauseLabel : '';
      if (!this.overlayTimer) this.armOverlay();
    }
    if (type === 'pause') {
      this.paused = true;
      if (this.playing && !this.seekControl.isBusy())
        this.status = this.pauseLabel;
      this.showOverlay();
    }
    if (type === 'ended') {
      this.saveHistory(false, true);
      this.stop();
      this.globals.toast('Просмотр завершён');
    }
    if (type === 'error' && this.playing) {
      const code = video.error?.code || 0;
      this.status =
        this.playing.download && code !== 4
          ? 'Не удалось прочитать скачанное видео. Скачайте его заново.'
          : code === 4
            ? 'Формат видео или аудио не поддерживается телевизором. Выберите другое видео или качество.'
            : 'Ошибка потока (' +
              code +
              '). ' +
              (this.playing.identity.online
                ? 'Проверьте доступ к ' +
                  this.onlineName +
                  ' или выберите другое качество.'
                : this.globals.source === 'filmix'
                  ? 'Проверьте Filmix или выберите другое качество.'
                  : 'Проверьте TorrServer и доступность сидов.');
      this.showOverlay();
    }
    if (type === 'timeupdate') {
      this.seekControl.update();
      this.syncTimeline();
      if (!this.overlayTimer) this.armOverlay();
      if (
        this.playing &&
        !this.seekControl.isBusy() &&
        Date.now() - this.playing.lastSave > 10000
      ) {
        this.playing.lastSave = Date.now();
        this.saveHistory();
      }
    }
  }
  onTimelineClick(event: MouseEvent) {
    if (!this.playing || Date.now() < this.suppressClickUntil) return;
    event.preventDefault();
    event.stopPropagation();
    this.closeEpisodes();
    const el = event.currentTarget as HTMLElement;
    el.focus();
    const rect = el.getBoundingClientRect();
    const position = pointerTime(
      event.clientX,
      rect.left,
      rect.width,
      this.video.duration,
    );
    if (position === null || !this.seekControl.to(position))
      this.globals.toast('Перемотка станет доступна после загрузки метаданных');
  }
  onPointer(event: PointerEvent) {
    if (event.type === 'pointerdown' && event.pointerType === 'touch')
      this.touchMouseUntil = Date.now() + 1000;
    if ((event.currentTarget as HTMLElement).id !== 'player-timeline') return;
    if (event.type === 'pointerdown') {
      if (
        !this.playing ||
        this.drag ||
        event.isPrimary === false ||
        event.button !== 0 ||
        this.video.readyState < 1 ||
        !Number.isFinite(this.video.duration) ||
        this.video.duration <= 0
      )
        return;
      this.drag = { id: event.pointerId, position: this.video.currentTime };
      this.closeEpisodes();
      (event.currentTarget as HTMLElement).focus();
      try {
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      } catch {}
    }
    if (!this.drag || this.drag.id !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (['pointercancel', 'lostpointercapture'].includes(event.type)) {
      this.suppressClickUntil = Date.now() + 500;
      this.cancelDrag();
      return;
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const position = pointerTime(
      event.clientX,
      rect.left,
      rect.width,
      this.video.duration,
    );
    if (position !== null) {
      this.drag.position = position;
      this.renderPosition(position);
      this.showOverlay();
    }
    if (event.type === 'pointerup') {
      const position = this.drag.position;
      this.drag = null;
      this.suppressClickUntil = Date.now() + 500;
      try {
        (event.currentTarget as HTMLElement).releasePointerCapture(
          event.pointerId,
        );
      } catch {}
      this.seekControl.to(position);
      this.showOverlay();
    }
  }
  private cancelDrag() {
    if (!this.drag) return;
    const id = this.drag.id;
    this.drag = null;
    try {
      document.getElementById('player-timeline')?.releasePointerCapture(id);
    } catch {}
    this.renderPosition(this.seekControl.target() ?? this.video.currentTime);
    this.showOverlay();
  }
  onMouseMove(event: MouseEvent) {
    if (
      !this.playing ||
      Date.now() < this.touchMouseUntil ||
      (
        event as MouseEvent & {
          sourceCapabilities?: { firesTouchEvents: boolean };
        }
      ).sourceCapabilities?.firesTouchEvents
    )
      return;
    if (
      this.pointer &&
      Math.abs(event.clientX - this.pointer.x) < 4 &&
      Math.abs(event.clientY - this.pointer.y) < 4
    )
      return;
    this.pointer = { x: event.clientX, y: event.clientY };
    this.showOverlay();
  }
  onVideoClick(event: MouseEvent) {
    if (!this.playing || event.target !== this.video) return;
    if (this.overlay) this.hideOverlay();
    else this.showOverlay();
  }
  keyDown(event: KeyboardEvent) {
    const code = event.keyCode,
      active = document.activeElement as HTMLElement,
      back =
        code === 461 ||
        code === 27 ||
        (code === 8 && active.tagName !== 'INPUT');
    if (code === 13) {
      if (this.enterHeld || event.repeat) {
        event.preventDefault();
        return;
      }
      this.enterHeld = true;
    }
    if (this.globals.navigation?.handleKeyDown(event)) return;
    if (code === 13 && !this.playing && active.tagName === 'BUTTON') {
      event.preventDefault();
      active.click();
      return;
    }
    if (
      code === 13 &&
      !this.playing &&
      active.tagName === 'INPUT' &&
      (active as HTMLInputElement).form
    ) {
      event.preventDefault();
      (active as HTMLInputElement).form!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      return;
    }
    if (this.playing && this.optionsOpen) {
      if (back || code === 40 || code === 38) {
        event.preventDefault();
        this.closeOptions();
        return;
      }
      if (code === 37 || code === 39) {
        event.preventDefault();
        const controls = [
            ...this.root!.querySelectorAll<
              HTMLButtonElement | HTMLSelectElement
            >('#player-options button, #player-options select'),
          ].filter((control) => !control.disabled),
          index = controls.findIndex((control) => control === active);
        controls[
          (index + (code === 37 ? -1 : 1) + controls.length) % controls.length
        ]?.focus();
        return;
      }
      if (code === 13) {
        event.preventDefault();
        if (active.tagName === 'BUTTON') active.click();
        return;
      }
    }
    if (this.playing && this.episodesOpen) {
      if (back || code === 38) {
        event.preventDefault();
        this.closeEpisodes();
        return;
      }
      if (code === 37 || code === 39) {
        event.preventDefault();
        this.focusEpisode(this.episodeIndex + (code === 37 ? -1 : 1));
        return;
      }
      if (code === 13) {
        event.preventDefault();
        const file = this.episodeFiles[this.episodeIndex];
        if (file) this.selectEpisode(file);
        return;
      }
      if (code === 40) {
        event.preventDefault();
        this.showOverlay();
        return;
      }
    }
    if (
      this.playing &&
      code === 13 &&
      (this.playing.failed || (active.id === 'player-back' && this.backVisible))
    ) {
      event.preventDefault();
      this.stop();
      return;
    }
    if (this.playing) {
      if (back || code === 413) {
        event.preventDefault();
        this.stop();
        return;
      }
      if ([13, 19, 415, 10252].includes(code)) {
        event.preventDefault();
        this.toggle();
        return;
      }
      if (code === 40 || code === 38) {
        event.preventDefault();
        if (code === 40) this.openEpisodes();
        else this.openOptions();
        return;
      }
      if ([37, 39, 412, 417].includes(code)) {
        event.preventDefault();
        this.seek((code === 37 || code === 412 ? -1 : 1) * this.step);
        return;
      }
      if (code === 405) {
        event.preventDefault();
        this.audioTrack();
        return;
      }
      this.showOverlay();
      return;
    }
    if (back) {
      event.preventDefault();
      this.globals.back();
      return;
    }
    if (code >= 37 && code <= 40 && this.globals.navigation?.navigate(code))
      event.preventDefault();
  }
  keyUp(event: KeyboardEvent) {
    if (event.keyCode === 13) {
      this.enterHeld = false;
      if (document.activeElement?.tagName === 'BUTTON' || this.playing)
        event.preventDefault();
    }
  }
}
declare global {
  interface Window {
    TWNativePlayer?: {
      play(
        url: string,
        title: string,
        resume: number,
        step: number,
        token: string,
        episodes: string,
        trackScope: string,
        sleepUntil: number,
      ): void;
    };
    TWAndroidPlayback?: (result: NativePlayback) => void;
    TWAndroidKey?: (code: number, down: boolean, repeat: boolean) => boolean;
    TWAndroidBack?: () => boolean;
  }
}
