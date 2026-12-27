import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { isNativeShell } from './bridge/native';
import { installPackWatch } from './content/packWatch';
import { installSilentWebUpdater } from './lib/silent-update';
import { AccountPage } from './pages/AccountPage';
import { DownloadPage } from './pages/DownloadPage';
import { HomePage } from './pages/HomePage';
import { AboutPage, PrivacyPage } from './pages/InfoPage';
import { LessonPage } from './pages/LessonPage';
import { RecordingsPage } from './pages/RecordingsPage';
import { WalkmanPage } from './pages/WalkmanPage';
import { WordbookPage } from './pages/WordbookPage';

export function App() {
  useEffect(() => {
    const uninstall = installSilentWebUpdater();
    const uninstallPackWatch = installPackWatch();
    // 仅 Web 端注册 PWA Service Worker；原生轻壳内禁止注册
    if (!isNativeShell() && 'serviceWorker' in navigator && import.meta.env.PROD) {
      void navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    return () => {
      uninstall();
      uninstallPackWatch();
    };
  }, []);

  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/lesson/:id" element={<LessonPage />} />
          <Route path="/walkman" element={<WalkmanPage />} />
          <Route path="/wordbook" element={<WordbookPage />} />
          <Route path="/recordings" element={<RecordingsPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/download" element={<DownloadPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
