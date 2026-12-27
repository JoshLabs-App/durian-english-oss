import { invokeNative, isNativeShell } from '../bridge/native';
import { lessonAudioKeys, lessonMediaUrl } from '../content/lessonInfo';
import type { Lesson } from '../content/types';

export interface CacheStats {
  bytes: number;
  files: number;
}

export async function getCacheStats(): Promise<CacheStats> {
  if (!isNativeShell()) return { bytes: 0, files: 0 };
  try {
    return await invokeNative<CacheStats>('cache.stats');
  } catch {
    return { bytes: 0, files: 0 };
  }
}

export async function clearAudioCache(): Promise<void> {
  if (!isNativeShell()) return;
  await invokeNative('cache.clear');
}

export async function getCachedLessonMap(lesson: Lesson): Promise<Record<string, string>> {
  if (!isNativeShell()) return {};
  const keys = lessonAudioKeys(lesson);
  if (!keys.length) return {};
  try {
    const res = await invokeNative<{ cached: Record<string, string> }>('cache.hasKeys', { keys });
    return res.cached ?? {};
  } catch {
    return {};
  }
}

export async function downloadLessonAudio(lesson: Lesson): Promise<number> {
  if (!isNativeShell()) return 0;
  const keys = lessonAudioKeys(lesson);
  const urls = keys.map((key) => ({ key, url: lessonMediaUrl(key) }));
  const res = await invokeNative<{ downloaded: number }>(
    'cache.downloadLesson',
    { lessonId: lesson.id, urls },
    180000,
  );
  return res.downloaded ?? 0;
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 100 * 1024 * 1024 ? 1 : 0)} MB`;
}
