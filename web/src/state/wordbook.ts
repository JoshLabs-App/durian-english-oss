import { useSyncExternalStore } from 'react';

export interface SavedWord {
  word: string;
  surface: string;
  sentence: string;
  zh?: string;
  lessonId: string;
  savedAt: number;
}

export const WORDBOOK_STORAGE_KEY = 'durian.wordbook.v1';

function readStorage(): Record<string, SavedWord> {
  try {
    const raw = localStorage.getItem(WORDBOOK_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, SavedWord>;
  } catch {
    /* ignore */
  }
  return {};
}

let state: Record<string, SavedWord> = readStorage();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function save() {
  try {
    localStorage.setItem(WORDBOOK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function reloadWordbook() {
  state = readStorage();
  emit();
}

export function isSaved(word: string): boolean {
  return state[word.toLowerCase()] !== undefined;
}

export function addWord(entry: Omit<SavedWord, 'savedAt'>) {
  const key = entry.word.toLowerCase();
  if (state[key]) return;
  state = { ...state, [key]: { ...entry, word: key, savedAt: Date.now() } };
  emit();
  save();
}

export function toggleWord(entry: Omit<SavedWord, 'savedAt'>): boolean {
  const key = entry.word.toLowerCase();
  const next = { ...state };
  if (next[key]) {
    delete next[key];
  } else {
    next[key] = { ...entry, word: key, savedAt: Date.now() };
  }
  state = next;
  emit();
  save();
  return state[key] !== undefined;
}

export function removeWord(word: string) {
  const key = word.toLowerCase();
  if (!state[key]) return;
  const next = { ...state };
  delete next[key];
  state = next;
  emit();
  save();
}

export function useWordbook(): Record<string, SavedWord> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

export function sortedWords(book: Record<string, SavedWord>): SavedWord[] {
  return Object.values(book).sort((a, b) => b.savedAt - a.savedAt);
}
