import { ArrowLeft, Download, Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { openExternalUrl } from '../bridge/native';
import { ChunkyButton } from '../components/ChunkyButton';

interface ReleaseItem {
  version: string;
  date: string;
  size_mb?: number;
  notes: string[];
}

interface ReleasesData {
  android_url: string;
  ios_url: string;
  releases: ReleaseItem[];
}

export function DownloadPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<ReleasesData | null>(null);

  useEffect(() => {
    fetch('/data/releases.json', { cache: 'no-cache' })
      .then((r) => r.json() as Promise<ReleasesData>)
      .then(setData)
      .catch(() => {});
  }, []);

  const latest = data?.releases?.[0];

  return (
    <div className="page-wrap no-bottom-dock">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 直接在线学
        </button>
        <strong>客户端下载</strong>
        <span />
      </header>

      <section className="hero">
        <div>
          <h1 className="hero-brand" style={{ fontSize: 28 }}>榴莲英语 App</h1>
          <p className="hero-story">外壳硬，里面甜。支持锁屏随身听、离线缓存与本机跟读录音。</p>
        </div>
        <img className="hero-mascot" src="/assets/mascot.png" alt="榴莲英语" />
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 20 }}>
        <ChunkyButton
          variant="brown"
          onClick={() => openExternalUrl(data?.ios_url || 'https://apps.apple.com/app/id6809924643')}
        >
          <Smartphone size={18} /> App Store 下载（iOS）
        </ChunkyButton>
        <ChunkyButton
          variant="green"
          onClick={() =>
            openExternalUrl(
              data?.android_url || 'https://durianenglish-media.joshlabs.app/releases/android/durianenglish-latest.apk',
            )
          }
        >
          <Download size={18} /> Android APK 直接下载
        </ChunkyButton>
      </div>

      {latest ? (
        <section className="card" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>
            最新版本 v{latest.version} · {latest.date}
            {latest.size_mb ? ` · ${latest.size_mb} MB` : ''}
          </h2>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {latest.notes.map((n, i) => (
              <li key={i} style={{ marginBottom: 6, fontSize: 15 }}>
                {n}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card">
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>全平台无缝体验</h2>
        <p style={{ margin: 0, fontSize: 15 }}>
          电脑与手机浏览器打开 <strong>durianenglish.joshlabs.app</strong> 即可直接学习，支持添加到主屏幕独立窗口；iOS 与 Android 客户端采用极薄原生轻壳，安装包体积大幅精简且自动后台静默热更。
        </p>
      </section>
    </div>
  );
}
