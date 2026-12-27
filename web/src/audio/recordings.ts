import { useSyncExternalStore } from 'react';
import { invokeNative, isNativeShell, type RecordingItem } from '../bridge/native';

export const recordingSupported = () => isNativeShell();

interface RecSnapshot {
  items: RecordingItem[];
  totalBytes: number;
  byKey: Record<string, RecordingItem>;
}

let snap: RecSnapshot = { items: [], totalBytes: 0, byKey: {} };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function recKey(lessonId: string, sentenceId: string): string {
  return `${lessonId}/${sentenceId}`;
}

export async function refreshRecordings(): Promise<void> {
  if (!isNativeShell()) return;
  try {
    const res = await invokeNative<{ items: RecordingItem[]; totalBytes: number }>('recorder.list');
    const byKey: Record<string, RecordingItem> = {};
    for (const item of res.items) {
      byKey[recKey(item.lessonId, item.sentenceId)] = item;
    }
    snap = { items: res.items, totalBytes: res.totalBytes, byKey };
    emit();
  } catch {
    /* ignore */
  }
}

export async function requestMicPermission(): Promise<boolean> {
  if (!isNativeShell()) return false;
  try {
    const res = await invokeNative<{ granted: boolean }>('recorder.requestPermission');
    return !!res.granted;
  } catch {
    return false;
  }
}

export async function startRecording(lessonId: string, sentenceId: string): Promise<boolean> {
  if (!isNativeShell()) return false;
  try {
    await invokeNative('recorder.start', { lessonId, sentenceId });
    return true;
  } catch {
    return false;
  }
}

export async function stopRecording(): Promise<{ saved: boolean; durationMs?: number }> {
  if (!isNativeShell()) return { saved: false };
  try {
    const res = await invokeNative<{ saved: boolean; durationMs?: number }>('recorder.stop');
    if (res.saved) await refreshRecordings();
    return res;
  } catch {
    return { saved: false };
  }
}

export async function deleteRecording(lessonId: string, sentenceId?: string): Promise<void> {
  if (!isNativeShell()) return;
  await invokeNative('recorder.delete', sentenceId ? { lessonId, sentenceId } : { lessonId });
  await refreshRecordings();
}

export async function getRecordingUri(lessonId: string, sentenceId: string): Promise<string | null> {
  if (!isNativeShell()) return null;
  const hit = snap.byKey[recKey(lessonId, sentenceId)];
  if (hit?.uri) return hit.uri;
  try {
    const res = await invokeNative<{ uri: string | null }>('recorder.getUri', { lessonId, sentenceId });
    return res.uri;
  } catch {
    return null;
  }
}

export function useRecordings(): RecSnapshot {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snap,
    () => snap,
  );
}
