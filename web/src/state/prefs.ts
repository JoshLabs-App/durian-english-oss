import { useSyncExternalStore } from 'react';

export type LangMode = 'en' | 'zh' | 'both';
export type AfterMode = 'stop' | 'loop' | 'next';

export interface Prefs {
  display: LangMode;
  speech: LangMode;
  after: AfterMode;
  textScale: number;
  rate: number;
  panelOpen: boolean;
  shadowing: boolean;
  record: boolean;
}

export const RATES = [0.75, 1, 1.25] as const;
export const TEXT_SCALE_MIN = 0.8;
export const TEXT_SCALE_MAX = 1.6;
export const TEXT_SCALE_STEP = 0.1;

export function clampTextScale(v: number): number {
  const r = Math.round(v * 10) / 10;
  return Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, r));
}

const KEY = 'durian.prefs.v2';
const DEFAULTS: Prefs = {
  display: 'both',
  speech: 'en',
  after: 'stop',
  textScale: 1,
  rate: 1,
  panelOpen: false,
  shadowing: false,
  record: true,
};
const SESSION_ONLY: (keyof Prefs)[] = ['after', 'shadowing'];

function readStorage(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Prefs>;
      for (const k of SESSION_ONLY) delete parsed[k];
      return { ...DEFAULTS, ...parsed };
    }
  } catch {
    /* ignore */
  }
  return DEFAULTS;
}

let state: Prefs = readStorage();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function setPrefs(patch: Partial<Prefs>) {
  state = { ...state, ...patch };
  emit();
  const persisted: Partial<Prefs> = { ...state };
  for (const k of SESSION_ONLY) delete persisted[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(persisted));
  } catch {
    /* ignore */
  }
}

export function usePrefs(): [Prefs, typeof setPrefs] {
  const prefs = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
  return [prefs, setPrefs];
}
