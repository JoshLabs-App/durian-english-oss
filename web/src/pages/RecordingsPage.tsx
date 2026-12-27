import { ArrowLeft, Play, Square, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { audioEngine } from '../audio/audioEngine';
import { formatBytes } from '../audio/offlineCache';
import { deleteRecording, recordingSupported, refreshRecordings, useRecordings } from '../audio/recordings';
import { getCatalogSync, loadCatalog } from '../content/store';
import { useContentRev } from '../content/packWatch';
import type { CatalogLesson } from '../content/types';

export function RecordingsPage() {
  const navigate = useNavigate();
  const rec = useRecordings();
  const [catalog, setCatalog] = useState<CatalogLesson[]>(() => getCatalogSync());
  const [playingKey, setPlayingKey] = useState<string | null>(null);

  useEffect(() => {
    void loadCatalog().then(setCatalog);
    void refreshRecordings();
    return audioEngine.on('audio.queueEnd', () => setPlayingKey(null));
  }, []);

  const contentRev = useContentRev();
  useEffect(() => {
    if (contentRev) void loadCatalog().then(setCatalog);
  }, [contentRev]);

  const grouped = useMemo(() => {
    const map = new Map<string, typeof rec.items>();
    for (const item of rec.items) {
      const list = map.get(item.lessonId) ?? [];
      list.push(item);
      map.set(item.lessonId, list);
    }
    return [...map.entries()];
  }, [rec.items]);

  const titleOf = (lessonId: string) => catalog.find((c) => c.id === lessonId)?.scene ?? lessonId;

  const togglePlay = async (key: string, uri: string) => {
    if (playingKey === key) {
      setPlayingKey(null);
      await audioEngine.stop();
      return;
    }
    setPlayingKey(key);
    await audioEngine.load({
      owner: 'clip',
      items: [{ id: key, uri, localPath: uri, title: '我的录音' }],
      index: 0,
      autoplay: true,
    });
  };

  return (
    <div className="page-wrap no-bottom-dock">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 首页
        </button>
        <strong>我的录音</strong>
        <span className="muted-text">{formatBytes(rec.totalBytes)}</span>
      </header>

      {!recordingSupported() ? (
        <section className="card">
          <p style={{ margin: 0 }}>浏览器暂不支持永久保存跟读录音。请使用 iOS / Android 客户端，录音仅存本机不上传。</p>
        </section>
      ) : grouped.length === 0 ? (
        <section className="card">
          <p style={{ margin: 0 }}>还没有录音。在课文页打开「跟读」即可自动录下你的跟读声音，仅存本机。</p>
        </section>
      ) : (
        <div className="lesson-list">
          {grouped.map(([lessonId, items]) => (
            <section key={lessonId} className="card" style={{ padding: 14 }}>
              <div className="top-bar" style={{ marginBottom: 8 }}>
                <strong>{titleOf(lessonId)}</strong>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void deleteRecording(lessonId)}
                >
                  <Trash2 size={14} /> 删整课
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {items.map((item) => {
                  const key = `${item.lessonId}/${item.sentenceId}`;
                  const active = playingKey === key;
                  return (
                    <div key={key} className="top-bar" style={{ marginBottom: 0 }}>
                      <span className="muted-text">
                        句子 {item.sentenceId} · {formatBytes(item.sizeBytes)}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className={`icon-btn ${active ? 'active' : ''}`}
                          onClick={() => void togglePlay(key, item.uri)}
                        >
                          {active ? <Square size={14} /> : <Play size={14} />}
                          {active ? '停止' : '播放'}
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => void deleteRecording(item.lessonId, item.sentenceId)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
