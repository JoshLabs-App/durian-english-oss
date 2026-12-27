/**
 * 榴莲英语 · Cloudflare Worker + D1 账号与云同步 API 客户端
 */
import { getShellKind } from '../bridge/native';
import { PROGRESS_STORAGE_KEY, type Progress } from '../state/progress';
import { WORDBOOK_STORAGE_KEY, type SavedWord } from '../state/wordbook';

export const ACCOUNT_API_BASE = (
  import.meta.env.VITE_API_BASE_URL || 'https://durianenglish.joshlabs.app/api'
).replace(/\/$/, '');

const TOKEN_KEY = 'durian.session.token.v1';

export interface AccountUser {
  id: string;
  email: string;
  provider?: string;
}

export function loadSessionToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function saveSessionToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function clearSessionToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

function detectDeviceLabel(): string {
  const shell = getShellKind();
  if (shell === 'ios') return '榴莲英语 iOS App';
  if (shell === 'android') return '榴莲英语 Android App';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone/i.test(ua)) return 'iPhone 浏览器';
  if (/Android/i.test(ua)) return 'Android 浏览器';
  if (/Macintosh/i.test(ua)) return 'Mac 浏览器';
  if (/Windows/i.test(ua)) return 'Windows 浏览器';
  return 'Web 设备';
}

async function api<T>(path: string, init: RequestInit = {}, token = loadSessionToken()): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${ACCOUNT_API_BASE}${path}`, { ...init, headers });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const errCode = data && typeof data.error === 'string' ? data.error : `http_${res.status}`;
    throw new Error(errCode);
  }
  return data as T;
}

export interface EmailLinkStart {
  pendingId?: string;
  pick?: number;
}

export async function requestEmailCode(email: string): Promise<EmailLinkStart> {
  return api<EmailLinkStart>('/auth/request-code', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  }, '');
}

/** 邮件「确认登录」后原窗口换会话：409 还没确认，401 已失效（JoshLabs 标准登录） */
export async function pollEmailLink(pendingId: string): Promise<{ token: string; user: AccountUser } | 'pending' | 'expired'> {
  try {
    const res = await fetch(`${ACCOUNT_API_BASE}/auth/verify-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pendingId, deviceLabel: detectDeviceLabel() }),
    });
    if (res.status === 409) return 'pending';
    if (!res.ok) return res.status === 401 ? 'expired' : 'pending';
    const data = (await res.json()) as { token: string; user: AccountUser };
    saveSessionToken(data.token);
    return data;
  } catch {
    return 'pending';
  }
}

export async function verifyEmailCode(email: string, code: string): Promise<{ token: string; user: AccountUser }> {
  const res = await api<{ token: string; user: AccountUser }>(
    '/auth/verify-code',
    {
      method: 'POST',
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        code: code.trim(),
        deviceLabel: detectDeviceLabel(),
      }),
    },
    '',
  );
  saveSessionToken(res.token);
  return res;
}

export async function fetchMe(): Promise<AccountUser | null> {
  const token = loadSessionToken();
  if (!token) return null;
  try {
    const res = await api<{ user: AccountUser }>('/me', { method: 'GET' }, token);
    return res.user;
  } catch (e) {
    if (e instanceof Error && (e.message === 'unauthorized' || e.message === 'http_401')) {
      clearSessionToken();
    }
    return null;
  }
}

export async function logoutSession(): Promise<void> {
  const token = loadSessionToken();
  if (token) {
    await api('/auth/logout', { method: 'POST', body: '{}' }, token).catch(() => {});
  }
  clearSessionToken();
}

export async function deleteAccountRemote(): Promise<void> {
  await api('/account', { method: 'DELETE' });
  clearSessionToken();
}

function readLocalProgress(): Progress {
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

function readLocalWordbook(): Record<string, SavedWord> {
  try {
    const raw = localStorage.getItem(WORDBOOK_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, SavedWord>;
  } catch {
    /* ignore */
  }
  return {};
}

function mergeProgress(local: Progress, cloud: Progress): Progress {
  const completed = { ...cloud.completed, ...local.completed };
  const positions: Record<string, number> = { ...cloud.positions };
  for (const [id, idx] of Object.entries(local.positions)) {
    positions[id] = Math.max(positions[id] ?? 0, idx);
  }
  return {
    completed,
    positions,
    lastLessonId: local.lastLessonId ?? cloud.lastLessonId,
    selectedStage: local.selectedStage ?? cloud.selectedStage,
  };
}

function mergeWordbook(
  local: Record<string, SavedWord>,
  cloud: Record<string, SavedWord>,
): Record<string, SavedWord> {
  const merged: Record<string, SavedWord> = { ...cloud };
  for (const [word, entry] of Object.entries(local)) {
    const existing = merged[word];
    if (!existing || entry.savedAt > existing.savedAt) merged[word] = entry;
  }
  return merged;
}

export type SyncResult = { ok: true; merged: boolean } | { ok: false; reason: string };

export async function pullAndMerge(): Promise<SyncResult> {
  if (!loadSessionToken()) return { ok: false, reason: 'not_signed_in' };
  try {
    const res = await api<{ data: { progress?: Progress; wordbook?: Record<string, SavedWord> } | null }>('/sync', {
      method: 'GET',
    });
    if (!res.data) return { ok: true, merged: false };
    const mergedProgress = mergeProgress(readLocalProgress(), res.data.progress ?? { completed: {}, positions: {} });
    const mergedWordbook = mergeWordbook(readLocalWordbook(), res.data.wordbook ?? {});
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(mergedProgress));
    localStorage.setItem(WORDBOOK_STORAGE_KEY, JSON.stringify(mergedWordbook));
    return { ok: true, merged: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'sync_failed' };
  }
}

export async function pushToCloud(): Promise<SyncResult> {
  if (!loadSessionToken()) return { ok: false, reason: 'not_signed_in' };
  try {
    await api('/sync', {
      method: 'PUT',
      body: JSON.stringify({
        schema_version: 1,
        progress: readLocalProgress(),
        wordbook: readLocalWordbook(),
      }),
    });
    return { ok: true, merged: false };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'sync_failed' };
  }
}
