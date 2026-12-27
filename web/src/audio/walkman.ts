import { useEffect, useState } from 'react';
import { AUDIO_BASE_URL } from '../content/lessonInfo';
import { loadWalkmanManifest } from '../content/store';
import type { WalkmanLesson } from '../content/types';
import { audioEngine } from './audioEngine';
import type { QueueItem } from '../bridge/native';

export type WalkmanMode = 'bi' | 'en' | 'x3';
type Track = 'bi' | 'en';

export const PASSES: Record<WalkmanMode, Track[]> = {
  bi: ['bi'],
  en: ['en'],
  x3: ['en', 'bi', 'en'],
};
export const PASS_NAME: Record<WalkmanMode, string[]> = {
  bi: ['中英文'],
  en: ['纯英文'],
  x3: ['第1遍 盲听', '第2遍 中英文', '第3遍 纯英文'],
};
export const MODE_NAME: Record<WalkmanMode, string> = {
  bi: '中英文',
  en: '纯英文',
  x3: '三遍',
};
export const WALKMAN_RATES = [1, 1.2] as const;

export type SleepOption = null | { kind: 'min'; min: number; until: number } | { kind: 'lesson' };

export interface WalkmanState {
  ready: boolean;
  lessons: WalkmanLesson[];
  idx: number;
  pass: number;
  time: number;
  mode: WalkmanMode;
  rate: number;
  playing: boolean;
  paused: boolean;
  started: boolean;
  sleep: SleepOption;
  prog: Record<string, number>;
  error: string | null;
}

const KEY = 'durian.walkman.v1';
const OWNER = 'walkman' as const;

let st: WalkmanState = {
  ready: false,
  lessons: [],
  idx: 0,
  pass: 0,
  time: 0,
  mode: 'bi',
  rate: 1,
  playing: false,
  paused: false,
  started: false,
  sleep: null,
  prog: {},
  error: null,
};

let baseUrl = `${AUDIO_BASE_URL}/`;
const subs = new Set<(s: WalkmanState) => void>();
let initPromise: Promise<void> | null = null;
let wired = false;
let lastSaveAt = 0;

function emit(patch: Partial<WalkmanState>) {
  st = { ...st, ...patch };
  subs.forEach((fn) => fn(st));
}

function save() {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        idx: st.idx,
        pass: st.pass,
        time: st.time,
        mode: st.mode,
        rate: st.rate,
        started: st.started,
        prog: st.prog,
      }),
    );
  } catch {
    /* ignore */
  }
}

export function passDur(l: WalkmanLesson, m: WalkmanMode, pass: number): number {
  const tracks = PASSES[m];
  return l[tracks[Math.min(pass, tracks.length - 1)]].dur;
}

export function lessonDur(l: WalkmanLesson, m: WalkmanMode): number {
  return PASSES[m].reduce((sum, t) => sum + l[t].dur, 0);
}

function qIndex(idx: number, pass: number, mode = st.mode): number {
  return idx * PASSES[mode].length + pass;
}

function fromQ(q: number, mode = st.mode): { idx: number; pass: number } {
  const n = PASSES[mode].length;
  return { idx: Math.floor(q / n), pass: q % n };
}

function buildQueue(mode: WalkmanMode): QueueItem[] {
  const n = PASSES[mode].length;
  return st.lessons.flatMap((l) =>
    PASSES[mode].map((track, p) => ({
      id: n > 1 ? `${l.id}#${p}` : l.id,
      uri: baseUrl + l[track].src,
      title: l.no,
      artist: `${l.name} · ${PASS_NAME[mode][p]}`,
    })),
  );
}

function wire() {
  if (wired) return;
  wired = true;

  audioEngine.on('audio.status', (s) => {
    if (s.owner !== OWNER || !st.playing) return;
    const { idx, pass } = fromQ(s.index);
    const lesson = st.lessons[idx];
    if (!lesson) return;

    const patch: Partial<WalkmanState> = {
      idx,
      pass,
      paused: !s.wantPlaying,
    };
    if (s.position > 0 || idx !== st.idx || pass !== st.pass) {
      patch.time = s.position;
    }
    if (s.playing) patch.error = null;

    if (s.position > 0) {
      const prevDur = PASSES[st.mode].slice(0, pass).reduce((a, k) => a + lesson[k].dur, 0);
      const total = lessonDur(lesson, st.mode);
      const pct = Math.min(1, (prevDur + s.position) / Math.max(1, total));
      if (pct > (st.prog[lesson.id] ?? 0)) {
        patch.prog = { ...st.prog, [lesson.id]: pct };
      }
    }
    emit(patch);
    const now = Date.now();
    if (now - lastSaveAt > 2000) {
      lastSaveAt = now;
      save();
    }
  });

  audioEngine.on('audio.ownerChanged', (ev) => {
    if (ev.previous === OWNER && st.playing) {
      emit({ playing: false, paused: true });
      save();
    }
  });

  audioEngine.on('audio.queueEnd', (ev) => {
    if (ev.owner !== OWNER) return;
    emit({ paused: true, sleep: ev.reason === 'stopAfter' ? null : st.sleep });
    save();
  });

  audioEngine.on('audio.sleep', (ev) => {
    if (ev.owner !== OWNER) return;
    emit({ paused: true, sleep: null });
    save();
  });

  audioEngine.on('audio.error', (ev) => {
    if (ev.owner !== OWNER) return;
    emit({ paused: true, error: ev.message || '暂时无法播放，请检查网络' });
  });
}

export function initWalkman(): Promise<void> {
  if (!initPromise) {
    initPromise = loadWalkmanManifest().then((m) => {
      baseUrl = m.base || `${AUDIO_BASE_URL}/`;
      let saved: Partial<WalkmanState> | null = null;
      try {
        saved = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<WalkmanState> | null;
      } catch {
        saved = null;
      }
      const mode: WalkmanMode = saved?.mode === 'en' || saved?.mode === 'x3' ? saved.mode : 'bi';
      const idx = Math.min(Math.max(0, saved?.idx ?? 0), Math.max(0, m.lessons.length - 1));
      const pass = mode === 'x3' ? Math.min(Math.max(0, saved?.pass ?? 0), 2) : 0;
      const rate = saved?.rate === 1.2 ? 1.2 : 1;
      emit({
        ready: true,
        lessons: m.lessons,
        idx,
        pass,
        time: saved?.time || 0,
        mode,
        rate,
        started: !!saved?.started,
        prog: saved?.prog ?? {},
      });
      wire();
    });
  }
  return initPromise;
}

export async function walkmanPlayAt(idx: number, pass = 0, position = 0) {
  await initWalkman();
  if (!st.lessons.length) return;
  const safeIdx = Math.max(0, Math.min(idx, st.lessons.length - 1));
  const safePass = Math.max(0, Math.min(pass, PASSES[st.mode].length - 1));
  const queue = buildQueue(st.mode);
  const stopAfter =
    st.sleep?.kind === 'lesson' ? qIndex(safeIdx, PASSES[st.mode].length - 1) : null;

  emit({ idx: safeIdx, pass: safePass, time: position, playing: true, paused: false, started: true, error: null });
  save();

  await audioEngine.setNowPlaying({
    album: '榴莲英语 · 随身听',
    skip: true,
    seek: true,
  });
  await audioEngine.load({
    owner: OWNER,
    items: queue,
    index: qIndex(safeIdx, safePass),
    position,
    rate: st.rate,
    repeatOne: false,
    stopAfter,
    autoplay: true,
    group: PASSES[st.mode].length,
  });
}

export async function walkmanToggle() {
  await initWalkman();
  if (!st.playing) {
    await walkmanPlayAt(st.idx, st.pass, st.time);
    return;
  }
  if (st.paused) {
    emit({ paused: false, error: null });
    await audioEngine.play();
  } else {
    emit({ paused: true });
    await audioEngine.pause();
    save();
  }
}

export async function walkmanNext() {
  if (st.playing) {
    await audioEngine.next();
  } else if (st.idx + 1 < st.lessons.length) {
    emit({ idx: st.idx + 1, pass: 0, time: 0 });
    save();
  }
}

export async function walkmanPrev() {
  if (st.playing) {
    await audioEngine.prev();
  } else if (st.idx > 0) {
    emit({ idx: st.idx - 1, pass: 0, time: 0 });
    save();
  }
}

export async function walkmanSeek(sec: number) {
  emit({ time: sec });
  if (st.playing) await audioEngine.seek(sec);
}

export async function walkmanSetMode(mode: WalkmanMode) {
  const wasPlaying = st.playing && !st.paused;
  emit({ mode, pass: 0, time: 0 });
  save();
  if (wasPlaying) {
    await walkmanPlayAt(st.idx, 0, 0);
  }
}

export async function walkmanSetRate(rate: number) {
  emit({ rate });
  save();
  if (st.playing) await audioEngine.setRate(rate);
}

export async function walkmanSetSleep(sleep: SleepOption) {
  emit({ sleep });
  if (!st.playing) return;
  if (!sleep) {
    await audioEngine.setSleepTimer(null);
    await audioEngine.setStopAfter(null);
  } else if (sleep.kind === 'lesson') {
    await audioEngine.setSleepTimer(null);
    await audioEngine.setStopAfter(qIndex(st.idx, PASSES[st.mode].length - 1));
  } else {
    await audioEngine.setStopAfter(null);
    await audioEngine.setSleepTimer(Math.max(1, (sleep.until - Date.now()) / 1000));
  }
}

export function useWalkman(): WalkmanState {
  const [snap, setSnap] = useState<WalkmanState>(st);
  useEffect(() => {
    subs.add(setSnap);
    setSnap(st);
    void initWalkman();
    return () => {
      subs.delete(setSnap);
    };
  }, []);
  return snap;
}
