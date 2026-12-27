import { useSyncExternalStore } from 'react';

export interface Progress {
  completed: Record<string, true>;
  lastLessonId?: string;
  positions: Record<string, number>;
  selectedStage?: number;
}

export const PROGRESS_STORAGE_KEY = 'durian.progress.v1';

function readStorage(): Progress {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Progress>;
      return {
        completed: p.completed ?? {},
        lastLessonId: p.lastLessonId,
        positions: p.positions ?? {},
        selectedStage: p.selectedStage,
      };
    }
  } catch {
    /* ignore */
  }
  return { completed: {}, positions: {} };
}

let state: Progress = readStorage();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function save() {
  try {
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function reloadProgress() {
  state = readStorage();
  emit();
}

export function markLessonOpened(id: string) {
  if (state.lastLessonId === id) return;
  state = { ...state, lastLessonId: id };
  emit();
  save();
}

export function markLessonCompleted(id: string) {
  const positions = { ...state.positions };
  delete positions[id];
  state = { ...state, completed: { ...state.completed, [id]: true }, positions };
  emit();
  save();
}

let posTimer: ReturnType<typeof setTimeout> | undefined;
export function markPosition(id: string, index: number) {
  if (state.positions[id] === index) return;
  state = { ...state, positions: { ...state.positions, [id]: index } };
  emit();
  if (posTimer) clearTimeout(posTimer);
  posTimer = setTimeout(save, 400);
}

export function setSelectedStage(stage: number) {
  if (state.selectedStage === stage) return;
  state = { ...state, selectedStage: stage };
  emit();
  save();
}

export function getPosition(id: string): number {
  return state.positions[id] ?? 0;
}

export function useProgress(): Progress {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}
