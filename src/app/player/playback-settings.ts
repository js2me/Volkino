import { action, makeObservable, observable } from 'mobx';

const rateKey = 'tw-playback-rate';
const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const minutes = [0, 5, 15, 30, 45, 60, 90];

export function rateLabel(rate: number) {
  return String(rate).replace('.', ',') + '×';
}

export const rateOptions = rates.map((id) => ({ id, label: rateLabel(id) }));
export const sleepOptions = minutes.map((id) => ({
  id,
  label: id ? id + ' мин' : 'Выключен',
}));

export function savedRate() {
  try {
    const rate = Number(localStorage.getItem(rateKey));
    if (rates.includes(rate)) return rate;
  } catch {}
  return 1;
}

export function applyRate(video: HTMLVideoElement, rate: number, save = false) {
  if (!rates.includes(rate)) return false;
  try {
    if (video.playbackRate !== rate) video.playbackRate = rate;
    if (video.playbackRate !== rate) return false;
  } catch {
    return false;
  }
  if (save) {
    try {
      localStorage.setItem(rateKey, String(rate));
    } catch {
      // The in-memory selection still works when storage is full or blocked.
    }
  }
  return true;
}

/** A session deadline, independent of media time, buffering and episode changes. */
export class SleepTimer {
  minutes = 0;
  remaining = 0;
  private until = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly pause: () => void) {
    makeObservable<this, 'tick'>(this, {
      minutes: observable,
      remaining: observable,
      set: action.bound,
      tick: action.bound,
    });
  }

  set(value: number) {
    if (!minutes.includes(value)) return;
    clearTimeout(this.timer);
    this.minutes = value;
    this.remaining = value * 60;
    this.until = Date.now() + this.remaining * 1000;
    if (value) this.timer = setTimeout(this.tick, 1000);
  }

  private tick() {
    const left = this.until - Date.now();
    if (left > 0) {
      this.remaining = Math.ceil(left / 1000);
      this.timer = setTimeout(this.tick, Math.min(left, 1000));
    } else {
      this.set(0);
      this.pause();
    }
  }
}
