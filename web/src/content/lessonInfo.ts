import { GAP_PARA_MS, GAP_SEG_MS, GAP_SENT_MS } from './audioTiming';
import { allSentences, type Lesson, type Sentence } from './types';

export const AUDIO_BASE_URL = (
  import.meta.env.VITE_AUDIO_BASE_URL || 'https://durianenglish-media.joshlabs.app'
).replace(/\/?$/, '');

export function lessonMediaUrl(key: string): string {
  return `${AUDIO_BASE_URL}/lessons/${key}`;
}

export function lessonDurationMs(lesson: Lesson): number {
  const ss = allSentences(lesson);
  const sum = ss.reduce((a, s) => a + (s.duration_ms || 0), 0);
  return sum > 0 ? sum : ss.length * 3000;
}

export function formatMinutes(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  return `约 ${m} 分钟`;
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function splitScene(scene: string): { place: string; event?: string } {
  const i = scene.indexOf(' / ');
  if (i < 0) return { place: scene };
  return { place: scene.slice(0, i), event: scene.slice(i + 3) };
}

export function paceLabel(wpm: number): string {
  if (wpm < 120) return '慢速';
  if (wpm < 140) return '中速';
  return '正常语速';
}

export function isDialogue(s: Sentence): boolean {
  const segs = s.segments;
  if (!segs || segs.length === 0) return false;
  return segs.every((seg) => seg.speaker !== 'narrator');
}

export function englishLine(s: Sentence): string {
  const segs = s.segments;
  if (!segs || segs.length === 0) return s.text;
  return segs.map((seg) => (seg.speaker === 'narrator' ? seg.text : `“${seg.text}”`)).join(' ');
}

export function chineseLine(s: Sentence): string | undefined {
  const zh = s.zh;
  if (!zh) return zh;
  if (isDialogue(s)) return zh.replace(/[「」]/g, '').trim();
  const open = (zh.match(/「/g) ?? []).length;
  const close = (zh.match(/」/g) ?? []).length;
  if (open === close) return zh;
  if (open > close) {
    const i = zh.lastIndexOf('「');
    return zh.slice(0, i) + zh.slice(i + 1);
  }
  const i = zh.indexOf('」');
  return zh.slice(0, i) + zh.slice(i + 1);
}

function splitZhBySegments(zh: string | undefined, segments: { speaker: string }[]): string[] | null {
  if (!zh) return null;
  const parts = zh.split(/(「[^」]*」)/g).filter((p) => p.length > 0);
  if (parts.length !== segments.length) return null;
  for (let i = 0; i < segments.length; i++) {
    const quoted = parts[i].startsWith('「');
    if (segments[i].speaker === 'narrator' ? quoted : !quoted) return null;
  }
  return parts.map((p, i) => (segments[i].speaker === 'narrator' ? p.trim() : p.replace(/[「」]/g, '').trim()));
}

export interface SentencePart {
  speaker: string | null;
  en: string;
  zh?: string;
}

export function sentenceParts(s: Sentence): SentencePart[] {
  const segs = s.segments;
  if (!segs || segs.length === 0) return [{ speaker: null, en: s.text, zh: s.zh }];
  const hasNarrator = segs.some((g) => g.speaker === 'narrator');
  const hasDialogue = segs.some((g) => g.speaker !== 'narrator');
  if (segs.length === 1 || !hasNarrator || !hasDialogue) {
    const first = segs[0];
    const speaker = first.speaker !== 'narrator' && first.speaker !== 'unknown' ? first.speaker : null;
    return [{ speaker, en: englishLine(s), zh: chineseLine(s) }];
  }
  const zhParts = splitZhBySegments(s.zh, segs);
  return segs.map((g, i) => ({
    speaker: g.speaker !== 'narrator' && g.speaker !== 'unknown' ? g.speaker : null,
    en: g.speaker === 'narrator' ? g.text : `“${g.text}”`,
    zh: zhParts ? zhParts[i] : i === segs.length - 1 ? chineseLine(s) : undefined,
  }));
}

export function partIndexAt(s: Sentence, offsetMs: number): number {
  const parts = sentenceParts(s);
  if (parts.length < 2) return 0;
  const segs = s.segments ?? [];
  let t = 0;
  for (let i = 0; i < segs.length; i++) {
    const d = segs[i].duration_ms;
    if (!d) return 0;
    t += d + (i > 0 ? GAP_SEG_MS : 0);
    if (offsetMs < t) return i;
  }
  return parts.length - 1;
}

export interface SentenceSpan {
  id: string;
  startMs: number;
  endMs: number;
}

export function fullTimeline(lesson: Lesson): SentenceSpan[] {
  const out: SentenceSpan[] = [];
  let t = lesson.audio_lead_ms ?? 0;
  for (const p of lesson.paragraphs) {
    p.sentences.forEach((s, i) => {
      if (!s.duration_ms || s.duration_ms <= 0) return;
      if (out.length) t += (i === 0 ? GAP_PARA_MS : GAP_SENT_MS) + (s.beat_ms ?? 0);
      out.push({ id: s.id, startMs: t, endMs: t + s.duration_ms });
      t += s.duration_ms;
    });
  }
  return out.length === allSentences(lesson).length ? out : [];
}

export function lessonAudioKeys(lesson: Lesson): string[] {
  const keys = new Set<string>();
  if (lesson.audio_full) keys.add(`${lesson.id}/${lesson.audio_full}`);
  for (const s of allSentences(lesson)) {
    if (s.duration_ms > 0 && s.audio) keys.add(`${lesson.id}/${s.audio}`);
    if (s.audio_zh) keys.add(`${lesson.id}/${s.audio_zh}`);
  }
  return [...keys];
}

export function pickRightSpeaker(lesson: Lesson): string | null {
  const ss = allSentences(lesson);
  const speakers = new Set<string>();
  for (const s of ss) {
    for (const p of sentenceParts(s)) {
      if (p.speaker) speakers.add(p.speaker);
    }
  }
  if (speakers.has('Wei')) return 'Wei';
  for (const ch of lesson.characters ?? []) {
    if (speakers.has(ch)) return ch;
  }
  return [...speakers][0] ?? null;
}
