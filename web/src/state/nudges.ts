import { useSyncExternalStore } from 'react';

export const LOGIN_NUDGE_AFTER = 5;
const KEY = 'durian.nudges.v1';

function read(): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, true>;
  } catch {
    return {};
  }
}

let state: Record<string, true> = read();
const listeners = new Set<() => void>();

export function markNudgeSeen(name: string) {
  if (state[name]) return;
  state = { ...state, [name]: true };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useNudgeSeen(name: string): boolean {
  const all = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
  return !!all[name];
}
