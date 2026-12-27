export interface Segment {
  speaker: string;
  text: string;
  duration_ms?: number;
}

export interface Sentence {
  id: string;
  text: string;
  audio: string;
  duration_ms: number;
  segments?: Segment[];
  zh?: string;
  audio_zh?: string;
  duration_zh_ms?: number;
  beat_ms?: number;
}

export interface Paragraph {
  i: number;
  sentences: Sentence[];
}

export interface LessonNotes {
  diff?: string;
  grammar?: string;
  speech?: string;
}

export interface Lesson {
  id: string;
  level: string;
  stage?: number | string;
  country: string;
  version: string;
  scene: string;
  status: string;
  target_words: string[];
  grammar_points: string[];
  characters: string[];
  audio_wpm: number;
  speakers?: string[];
  paragraphs: Paragraph[];
  audio_full: string;
  audio_lead_ms?: number;
  notes: LessonNotes;
}

export interface CatalogLesson {
  id: string;
  stage: 1 | 2 | 3 | 4;
  level: string;
  scene: string;
  status: string;
  audio_wpm: number;
  audio_full: string;
  durationMs: number;
  sentenceCount: number;
  hasAudio: boolean;
}

export interface WalkmanLesson {
  id: string;
  no: string;
  name: string;
  level: string;
  bi: { src: string; dur: number };
  en: { src: string; dur: number };
}

export interface WalkmanManifest {
  version: number;
  base: string;
  lessons: WalkmanLesson[];
}

export function allSentences(lesson: Lesson): Sentence[] {
  return lesson.paragraphs.flatMap((p) => p.sentences);
}

export function hasGeneratedAudio(lesson: Lesson): boolean {
  return allSentences(lesson).some((s) => s.duration_ms > 0);
}
