/**
 * 全局唯一音频调度引擎：
 * - 在 iOS / Android 10% 原生壳中，直接走 DurianNative.audio.*（复用 DurianPlayer.swift / DurianPlayer.kt，
 *   享受原生队列、锁屏线控、按组切课、后台连播、来电中断暂停）。
 * - 在 Web 浏览器 / PWA 中，自动使用内置 HTML5 Audio 队列引擎（同构事件模型）。
 */
import {
  invokeNative,
  isNativeShell,
  onNativeEvent,
  type AudioLoadParams,
  type AudioOwner,
  type AudioStatus,
  type NativeEventMap,
  type NowPlayingParams,
  type QueueItem,
} from '../bridge/native';

type AudioEventName =
  | 'audio.status'
  | 'audio.itemEnd'
  | 'audio.queueEnd'
  | 'audio.error'
  | 'audio.remote'
  | 'audio.ownerChanged'
  | 'audio.interrupted'
  | 'audio.stopAt'
  | 'audio.sleep';

class WebAudioQueueEngine {
  private el: HTMLAudioElement;
  private owner: AudioOwner | '' = '';
  private items: QueueItem[] = [];
  private index = 0;
  private rate = 1;
  private repeatOne = false;
  private stopAfter: number | null = null;
  private stopAt: number | null = null;
  private group = 1;
  private wantPlaying = false;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Map<string, Set<(p: unknown) => void>>();

  constructor() {
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.addEventListener('timeupdate', () => this.onTimeUpdate());
    this.el.addEventListener('play', () => this.emitStatus());
    this.el.addEventListener('pause', () => this.emitStatus());
    this.el.addEventListener('waiting', () => this.emitStatus());
    this.el.addEventListener('playing', () => this.emitStatus());
    this.el.addEventListener('ended', () => this.onEnded());
    this.el.addEventListener('error', () => {
      if (!this.owner) return;
      this.wantPlaying = false;
      this.emit('audio.error', {
        owner: this.owner,
        index: this.index,
        remote: true,
        message: this.el.error?.message || '音频加载失败',
        code: this.el.error?.code ?? -1,
      });
      this.emitStatus();
    });
  }

  on<K extends AudioEventName>(name: K, fn: (payload: NativeEventMap[K]) => void): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    const wrapped = fn as (p: unknown) => void;
    set.add(wrapped);
    return () => set?.delete(wrapped);
  }

  private emit<K extends AudioEventName>(name: K, payload: NativeEventMap[K]) {
    const set = this.listeners.get(name);
    if (!set) return;
    for (const fn of Array.from(set)) fn(payload);
  }

  getStatus(): AudioStatus {
    return {
      owner: this.owner,
      index: this.index,
      id: this.items[this.index]?.id ?? '',
      position: Number.isFinite(this.el.currentTime) ? this.el.currentTime : 0,
      duration: Number.isFinite(this.el.duration) ? this.el.duration : 0,
      playing: !this.el.paused && !this.el.ended,
      buffering: this.wantPlaying && this.el.readyState < 3,
      wantPlaying: this.wantPlaying,
    };
  }

  private emitStatus() {
    this.emit('audio.status', this.getStatus());
  }

  private onTimeUpdate() {
    if (this.stopAt !== null && this.el.currentTime >= this.stopAt) {
      const pos = this.el.currentTime;
      this.stopAt = null;
      this.wantPlaying = false;
      this.el.pause();
      if (this.owner) {
        this.emit('audio.stopAt', { owner: this.owner, index: this.index, position: pos });
      }
    }
    this.emitStatus();
  }

  private onEnded() {
    if (!this.owner) return;
    const owner = this.owner;
    this.emit('audio.itemEnd', { owner, index: this.index });

    if (this.repeatOne) {
      this.el.currentTime = 0;
      void this.el.play().catch(() => {});
      return;
    }

    if (this.stopAfter !== null && this.index === this.stopAfter) {
      this.stopAfter = null;
      this.wantPlaying = false;
      if (this.index + 1 < this.items.length) {
        this.loadIndex(this.index + 1, 0, false);
      }
      this.emit('audio.queueEnd', { owner, index: this.index, reason: 'stopAfter' });
      return;
    }

    if (this.index + 1 < this.items.length) {
      this.loadIndex(this.index + 1, 0, true);
    } else {
      this.wantPlaying = false;
      this.emit('audio.queueEnd', { owner, index: this.index, reason: 'end' });
    }
  }

  private loadIndex(idx: number, pos: number, autoplay: boolean) {
    const item = this.items[idx];
    if (!item) return;
    this.index = idx;
    this.stopAt = null;
    if (this.el.src !== item.uri) {
      this.el.src = item.uri;
    }
    this.el.playbackRate = this.rate;
    const seekAndPlay = () => {
      if (pos > 0) {
        try {
          this.el.currentTime = pos;
        } catch {
          /* ignore */
        }
      }
      if (autoplay) {
        this.wantPlaying = true;
        void this.el.play().catch(() => {
          this.wantPlaying = false;
          this.emitStatus();
        });
      }
      this.emitStatus();
    };
    if (this.el.readyState >= 1 || pos <= 0) {
      seekAndPlay();
    } else {
      this.el.addEventListener('loadedmetadata', seekAndPlay, { once: true });
      this.el.load();
    }
    this.updateMediaSession(item);
  }

  private updateMediaSession(item?: QueueItem, meta?: NowPlayingParams | null) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      if (meta === null) {
        navigator.mediaSession.metadata = null;
        return;
      }
      navigator.mediaSession.metadata = new MediaMetadata({
        title: item?.title || meta?.title || '榴莲英语',
        artist: item?.artist || meta?.artist || '榴莲英语',
        album: meta?.album || '榴莲英语',
        artwork: [{ src: '/assets/icon.png', sizes: '512x512', type: 'image/png' }],
      });
      navigator.mediaSession.setActionHandler('play', () => this.play());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('nexttrack', () => this.next());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.prev());
    } catch {
      /* ignore */
    }
  }

  load(params: AudioLoadParams) {
    if (this.owner && this.owner !== params.owner) {
      this.emit('audio.ownerChanged', { previous: this.owner, owner: params.owner });
    }
    this.owner = params.owner;
    this.items = params.items;
    this.rate = params.rate ?? 1;
    this.repeatOne = !!params.repeatOne;
    this.stopAfter = params.stopAfter ?? null;
    this.group = Math.max(1, params.group ?? 1);
    this.stopAt = null;
    const idx = Math.max(0, Math.min(params.index ?? 0, Math.max(0, this.items.length - 1)));
    this.loadIndex(idx, params.position ?? 0, !!params.autoplay);
  }

  play() {
    if (!this.owner || !this.items.length) return;
    this.wantPlaying = true;
    this.el.playbackRate = this.rate;
    void this.el.play().catch(() => {
      this.wantPlaying = false;
      this.emitStatus();
    });
  }

  pause() {
    this.wantPlaying = false;
    this.el.pause();
    this.emitStatus();
  }

  stop() {
    this.wantPlaying = false;
    this.el.pause();
    this.stopAt = null;
    this.owner = '';
    this.items = [];
    this.updateMediaSession(undefined, null);
    this.emitStatus();
  }

  seek(sec: number) {
    try {
      this.el.currentTime = Math.max(0, sec);
    } catch {
      /* ignore */
    }
    this.emitStatus();
  }

  skipTo(i: number) {
    if (i < 0 || i >= this.items.length) return;
    this.loadIndex(i, 0, this.wantPlaying);
  }

  next() {
    const target = this.index - (this.index % this.group) + this.group;
    if (target < this.items.length) this.skipTo(target);
  }

  prev() {
    const start = this.index - (this.index % this.group);
    if (this.index > start) this.skipTo(start);
    else if (this.el.currentTime > 5 || start === 0) this.seek(0);
    else this.skipTo(start - this.group);
  }

  setRate(r: number) {
    this.rate = r;
    this.el.playbackRate = r;
  }

  setRepeat(one: boolean) {
    this.repeatOne = one;
  }

  setStopAfter(i: number | null) {
    this.stopAfter = i;
  }

  setStopAt(sec: number | null) {
    this.stopAt = sec;
  }

  setSleepTimer(sec: number | null) {
    if (this.sleepTimer) clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
    if (sec && sec > 0) {
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.pause();
        if (this.owner) this.emit('audio.sleep', { owner: this.owner });
      }, sec * 1000);
    }
  }

  setNowPlaying(meta: NowPlayingParams | null) {
    this.updateMediaSession(this.items[this.index], meta);
  }
}

const webEngine = new WebAudioQueueEngine();

export const audioEngine = {
  async load(params: AudioLoadParams) {
    if (isNativeShell()) return invokeNative('audio.load', params as unknown as Record<string, unknown>);
    webEngine.load(params);
  },
  async play() {
    if (isNativeShell()) return invokeNative('audio.play');
    webEngine.play();
  },
  async pause() {
    if (isNativeShell()) return invokeNative('audio.pause');
    webEngine.pause();
  },
  async stop() {
    if (isNativeShell()) return invokeNative('audio.stop');
    webEngine.stop();
  },
  async seek(position: number) {
    if (isNativeShell()) return invokeNative('audio.seek', { position });
    webEngine.seek(position);
  },
  async skipTo(index: number) {
    if (isNativeShell()) return invokeNative('audio.skipTo', { index });
    webEngine.skipTo(index);
  },
  async next() {
    if (isNativeShell()) return invokeNative('audio.next');
    webEngine.next();
  },
  async prev() {
    if (isNativeShell()) return invokeNative('audio.prev');
    webEngine.prev();
  },
  async setRate(rate: number) {
    if (isNativeShell()) return invokeNative('audio.setRate', { rate });
    webEngine.setRate(rate);
  },
  async setRepeat(repeatOne: boolean) {
    if (isNativeShell()) return invokeNative('audio.setRepeat', { repeatOne });
    webEngine.setRepeat(repeatOne);
  },
  async setStopAfter(index: number | null) {
    if (isNativeShell()) return invokeNative('audio.setStopAfter', { index });
    webEngine.setStopAfter(index);
  },
  async setStopAt(position: number | null) {
    if (isNativeShell()) return invokeNative('audio.setStopAt', { position });
    webEngine.setStopAt(position);
  },
  async setSleepTimer(seconds: number | null) {
    if (isNativeShell()) return invokeNative('audio.setSleepTimer', { seconds });
    webEngine.setSleepTimer(seconds);
  },
  async setNowPlaying(meta: NowPlayingParams | null) {
    if (isNativeShell()) return invokeNative('audio.setNowPlaying', { meta });
    webEngine.setNowPlaying(meta);
  },
  async getStatus(): Promise<AudioStatus> {
    if (isNativeShell()) return invokeNative<AudioStatus>('audio.getStatus');
    return webEngine.getStatus();
  },
  on<K extends AudioEventName>(name: K, fn: (payload: NativeEventMap[K]) => void): () => void {
    if (isNativeShell()) return onNativeEvent(name, fn);
    return webEngine.on(name, fn);
  },
};

export function speakEnglishWord(word: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.lang = 'en-US';
    u.rate = 0.92;
    window.speechSynthesis.speak(u);
  } catch {
    /* ignore */
  }
}
