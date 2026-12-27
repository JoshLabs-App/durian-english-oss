import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { onNativeEvent } from '../bridge/native';
import { reloadProgress } from '../state/progress';
import { reloadWordbook } from '../state/wordbook';
import {
  deleteAccountRemote,
  fetchMe,
  logoutSession,
  pollEmailLink,
  pullAndMerge,
  pushToCloud,
  requestEmailCode,
  verifyEmailCode,
  type AccountUser,
} from './accountApi';

export type SyncState = 'idle' | 'syncing' | 'done' | 'error';

interface AuthContextValue {
  user: AccountUser | null;
  loading: boolean;
  signingIn: 'email' | null;
  syncState: SyncState;
  sendEmailOtp: (email: string) => Promise<{ ok: boolean; reason?: string; pendingId?: string; pick?: number }>;
  pollEmailLink: (pendingId: string) => Promise<'ok' | 'pending' | 'expired'>;
  verifyEmailOtp: (email: string, code: string) => Promise<{ ok: boolean; reason?: string }>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<{ ok: boolean; reason?: string }>;
  syncNow: () => Promise<{ ok: boolean; reason?: string }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState<'email' | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('idle');


  useEffect(() => {
    void fetchMe().then((u) => {
      setUser(u);
      setLoading(false);
    });
  }, []);

  const runInitialSync = useCallback(async () => {
    setSyncState('syncing');
    const r1 = await pullAndMerge();
    if (r1.ok && r1.merged) {
      reloadProgress();
      reloadWordbook();
    }
    if (r1.ok) {
      const r2 = await pushToCloud();
      setSyncState(r2.ok ? 'done' : 'error');
      return r2;
    }
    setSyncState('error');
    return r1;
  }, []);

  useEffect(() => {
    if (!user) return;
    void runInitialSync();
  }, [user?.id, runInitialSync]);

  // 切后台时推一次云端
  useEffect(() => {
    if (!user) return;
    const onHide = () => {
      if (document.hidden) void pushToCloud();
    };
    document.addEventListener('visibilitychange', onHide);
    const unsub = onNativeEvent('app.lifecycle', (ev) => {
      if (ev.state === 'background') void pushToCloud();
    });
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      unsub();
    };
  }, [user?.id]);

  const sendEmailOtp = useCallback(async (email: string) => {
    setSigningIn('email');
    try {
      const started = await requestEmailCode(email);
      return { ok: true, pendingId: started.pendingId, pick: started.pick };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : '发送验证码失败' };
    } finally {
      setSigningIn(null);
    }
  }, []);

  const pollLink = useCallback(async (pendingId: string) => {
    const res = await pollEmailLink(pendingId);
    if (typeof res === 'string') return res;
    setUser(res.user);
    return 'ok' as const;
  }, []);

  const verifyEmailOtp = useCallback(async (email: string, code: string) => {
    setSigningIn('email');
    try {
      const auth = await verifyEmailCode(email, code);
      setUser(auth.user);
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : '验证码错误或已过期' };
    } finally {
      setSigningIn(null);
    }
  }, []);

  const signOut = useCallback(async () => {
    await pushToCloud().catch(() => {});
    await logoutSession();
    setUser(null);
    setSyncState('idle');
  }, []);

  const deleteAccount = useCallback(async () => {
    try {
      await deleteAccountRemote();
      setUser(null);
      setSyncState('idle');
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : '删除账号失败' };
    }
  }, []);

  const syncNow = useCallback(async () => {
    return runInitialSync();
  }, [runInitialSync]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      signingIn,
      syncState,
      sendEmailOtp,
      pollEmailLink: pollLink,
      verifyEmailOtp,
      signOut,
      deleteAccount,
      syncNow,
    }),
    [
      user,
      loading,
      signingIn,
      syncState,
      sendEmailOtp,
      verifyEmailOtp,
      signOut,
      deleteAccount,
      syncNow,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
