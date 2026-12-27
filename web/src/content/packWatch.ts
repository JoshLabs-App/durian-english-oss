import { useEffect, useState } from 'react';
import { isNativeShell, onNativeEvent } from '../bridge/native';
import { resetContentCaches } from './store';

/**
 * 原生壳「新包装好当次生效」（全系标准第 4 节，听到 D-324 同款）。
 * 壳装好热更包后读文件立刻走新包，但只在切后台时才整页刷新；这里在前台定时读本地
 * pack-manifest.json（本机文件，不耗流量），bundleId 变了就清内容缓存并通知页面重读目录。
 * 目录没变什么都不发生，零打扰；网页端由 silent-update 负责，这里不跑。
 */
export const CONTENT_UPDATE_EVENT = 'durian:content-update';

let installed = false;
let bootBundle: string | null = null;
let probing = false;

async function probe(): Promise<void> {
  if (probing) return;
  probing = true;
  try {
    const res = await fetch('/pack-manifest.json', { cache: 'no-store' });
    if (!res.ok) return;
    const id = ((await res.json()) as { bundleId?: string }).bundleId ?? null;
    if (!id) return;
    if (bootBundle === null) {
      bootBundle = id;
    } else if (id !== bootBundle) {
      bootBundle = id;
      resetContentCaches();
      window.dispatchEvent(new Event(CONTENT_UPDATE_EVENT));
    }
  } catch {
    // 读不到就等下一轮
  } finally {
    probing = false;
  }
}

export function installPackWatch(): () => void {
  if (installed || typeof window === 'undefined' || !isNativeShell()) return () => {};
  installed = true;
  void probe();
  // 回前台后壳会去检查并下载新包，下载要几秒到几十秒，所以前台每 20 秒看一次本地清单。
  const timer = setInterval(() => {
    if (!document.hidden) void probe();
  }, 20_000);
  const off = onNativeEvent('app.lifecycle', (ev) => {
    if (ev.state === 'foreground') void probe();
  });
  return () => {
    clearInterval(timer);
    off();
    installed = false;
  };
}

/** 页面把它放进读目录的 useEffect 依赖：新包装好后自动重读。 */
export function useContentRev(): number {
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const bump = () => setRev((r) => r + 1);
    window.addEventListener(CONTENT_UPDATE_EVENT, bump);
    return () => window.removeEventListener(CONTENT_UPDATE_EVENT, bump);
  }, []);
  return rev;
}
