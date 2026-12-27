/**
 * 榴莲英语 · 唯一跨端桥接契约（Web ↔ iOS WKWebView ↔ Android WebView）
 * 与 docs/THIN-SHELL-CONTRACT.md 及 web/scripts/check-contracts.mjs 强一致。
 */

export type ShellKind = 'web' | 'ios' | 'android';

export type AudioOwner = 'walkman' | 'lesson' | 'clip';

export interface QueueItem {
  id: string;
  uri: string;
  localPath?: string;
  title?: string;
  artist?: string;
}

export interface AudioLoadParams {
  owner: AudioOwner;
  items: QueueItem[];
  index?: number;
  position?: number;
  rate?: number;
  repeatOne?: boolean;
  stopAfter?: number | null;
  autoplay?: boolean;
  group?: number;
}

export interface NowPlayingParams {
  title?: string;
  artist?: string;
  album?: string;
  artwork?: string;
  skip?: boolean;
  seek?: boolean;
}

export interface AudioStatus {
  owner: AudioOwner | '';
  index: number;
  id: string;
  position: number;
  duration: number;
  playing: boolean;
  buffering: boolean;
  wantPlaying: boolean;
}

export interface RecordingItem {
  lessonId: string;
  sentenceId: string;
  path: string;
  uri: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface NativeEventMap {
  'audio.status': AudioStatus;
  'audio.itemEnd': { owner: AudioOwner; index: number };
  'audio.queueEnd': { owner: AudioOwner; index: number; reason: 'end' | 'stopAfter' };
  'audio.error': { owner: AudioOwner; index: number; remote: boolean; message: string; code: number };
  'audio.remote': { owner: AudioOwner; command: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek' };
  'audio.ownerChanged': { previous: AudioOwner; owner: AudioOwner };
  'audio.interrupted': { owner: AudioOwner; kind: 'began' | 'ended' | 'route' };
  'audio.stopAt': { owner: AudioOwner; index: number; position: number };
  'audio.sleep': { owner: AudioOwner };
  'cache.progress': { lessonId: string; done: number; total: number };
  'app.lifecycle': { state: 'foreground' | 'background' };
}

export const NATIVE_METHODS = [
  'audio.load',
  'audio.play',
  'audio.pause',
  'audio.stop',
  'audio.seek',
  'audio.skipTo',
  'audio.next',
  'audio.prev',
  'audio.setRate',
  'audio.setRepeat',
  'audio.setStopAfter',
  'audio.setStopAt',
  'audio.setSleepTimer',
  'audio.setNowPlaying',
  'audio.getStatus',
  'recorder.requestPermission',
  'recorder.start',
  'recorder.stop',
  'recorder.list',
  'recorder.delete',
  'recorder.getUri',
  'cache.downloadLesson',
  'cache.hasKeys',
  'cache.stats',
  'cache.clear',
  'system.openExternal',
  'system.haptic',
  'system.checkUpdate',
] as const;

export type NativeMethod = (typeof NATIVE_METHODS)[number];

declare global {
  interface Window {
    __DURIAN_SHELL__?: 'ios' | 'android';
    __DURIAN_NATIVE_VERSION__?: string;
    webkit?: {
      messageHandlers?: {
        durianNative?: { postMessage: (msg: unknown) => void };
      };
    };
    __durianAndroid?: {
      invoke: (id: string, method: string, paramsJson: string) => void;
    };
    __durianNativeCallback?: (id: string, ok: boolean, payload: unknown) => void;
    __durianNativeEvent?: (name: string, payload: unknown) => void;
  }
}

export function getShellKind(): ShellKind {
  if (typeof window === 'undefined') return 'web';
  if (window.__DURIAN_SHELL__ === 'ios') return 'ios';
  if (window.__DURIAN_SHELL__ === 'android') return 'android';
  return 'web';
}

export function isNativeShell(): boolean {
  return getShellKind() !== 'web';
}

export function getNativeVersion(): string | null {
  if (typeof window === 'undefined') return null;
  return window.__DURIAN_NATIVE_VERSION__ ?? null;
}

type PendingCall = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const pending = new Map<string, PendingCall>();
const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
let seq = 0;

function ensureGlobalHooks() {
  if (typeof window === 'undefined') return;
  if (!window.__durianNativeCallback) {
    window.__durianNativeCallback = (id: string, ok: boolean, payload: unknown) => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      clearTimeout(entry.timer);
      if (ok) {
        entry.resolve(payload);
      } else {
        const msg = typeof payload === 'string' ? payload : JSON.stringify(payload ?? 'native_error');
        entry.reject(new Error(msg));
      }
    };
  }
  if (!window.__durianNativeEvent) {
    window.__durianNativeEvent = (name: string, payload: unknown) => {
      const set = eventListeners.get(name);
      if (!set) return;
      for (const fn of Array.from(set)) {
        try {
          fn(payload);
        } catch {
          /* ignore listener error */
        }
      }
    };
  }
}

ensureGlobalHooks();

export function invokeNative<T = unknown>(method: NativeMethod, params: Record<string, unknown> = {}, timeoutMs = 20000): Promise<T> {
  ensureGlobalHooks();
  const shell = getShellKind();
  if (shell === 'web') {
    return Promise.reject(new Error(`native_unavailable:${method}`));
  }
  const id = `dn_${Date.now()}_${++seq}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`native_timeout:${method}`));
    }, timeoutMs);

    pending.set(id, {
      resolve: (v) => resolve(v as T),
      reject,
      timer,
    });

    try {
      if (shell === 'ios' && window.webkit?.messageHandlers?.durianNative) {
        window.webkit.messageHandlers.durianNative.postMessage({ id, method, params });
      } else if (shell === 'android' && window.__durianAndroid) {
        window.__durianAndroid.invoke(id, method, JSON.stringify(params));
      } else {
        clearTimeout(timer);
        pending.delete(id);
        reject(new Error(`native_bridge_missing:${shell}`));
      }
    } catch (e) {
      clearTimeout(timer);
      pending.delete(id);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

export function onNativeEvent<K extends keyof NativeEventMap>(
  name: K,
  listener: (payload: NativeEventMap[K]) => void,
): () => void {
  ensureGlobalHooks();
  let set = eventListeners.get(name);
  if (!set) {
    set = new Set();
    eventListeners.set(name, set);
  }
  const wrapped = listener as (payload: unknown) => void;
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
  };
}

export function triggerHaptic(style: 'light' | 'medium' | 'selection' = 'light') {
  if (isNativeShell()) {
    void invokeNative('system.haptic', { style }, 1500).catch(() => {});
  }
}

export function openExternalUrl(url: string) {
  if (isNativeShell()) {
    void invokeNative('system.openExternal', { url }, 3000).catch(() => {
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
