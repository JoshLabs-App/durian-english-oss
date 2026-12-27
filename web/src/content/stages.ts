import type { CatalogLesson } from './types';

export interface Stage {
  id: 1 | 2 | 3 | 4;
  name: string;
  level: string;
  plannedLessons: number;
  vocab: string;
  outcome: string;
  benchmark: string;
}

export const STAGES: Stage[] = [
  {
    id: 1,
    name: '一阶',
    level: 'A1',
    plannedLessons: 72,
    vocab: '500 词',
    outcome: '听懂最简单的问答，能自我介绍',
    benchmark: '零基础起步',
  },
  {
    id: 2,
    name: '二阶',
    level: 'A2–B1',
    plannedLessons: 96,
    vocab: '1000–2000 词',
    outcome: '能在美国生活：租房、看病、办卡，听懂慢速对话',
    benchmark: '约雅思 4.5–5.5',
  },
  {
    id: 3,
    name: '三阶',
    level: 'B1–B2',
    plannedLessons: 60,
    vocab: '2000–3500 词',
    outcome: '能聊天，看懂邮件和短信，听懂正常语速',
    benchmark: '约雅思 5.5–6.5',
  },
  {
    id: 4,
    name: '四阶',
    level: 'B2–C1',
    plannedLessons: 48,
    vocab: '3500–5000 词',
    outcome: '听懂播客、情景喜剧和玩笑',
    benchmark: '约雅思 6.5–7',
  },
];

export function lessonsByStage(lessons: CatalogLesson[]): Record<Stage['id'], CatalogLesson[]> {
  const out: Record<Stage['id'], CatalogLesson[]> = { 1: [], 2: [], 3: [], 4: [] };
  for (const l of lessons) {
    out[l.stage].push(l);
  }
  return out;
}
