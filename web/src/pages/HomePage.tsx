import { Bookmark, Check, CloudDownload, Leaf, Mic, Play, User } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { clearAudioCache, formatBytes, getCacheStats } from '../audio/offlineCache';
import { recordingSupported, refreshRecordings, useRecordings } from '../audio/recordings';
import { useWalkman } from '../audio/walkman';
import { useAuth } from '../auth/AuthContext';
import { isNativeShell } from '../bridge/native';
import { ChunkyButton } from '../components/ChunkyButton';
import { WalkmanBar } from '../components/WalkmanBar';
import { BUILT_AT } from '../content/audioTiming';
import { formatMinutes, splitScene } from '../content/lessonInfo';
import { lessonsByStage, STAGES, type Stage } from '../content/stages';
import { getCatalogSync, loadCatalog } from '../content/store';
import { useContentRev } from '../content/packWatch';
import type { CatalogLesson } from '../content/types';
import { LOGIN_NUDGE_AFTER, markNudgeSeen, useNudgeSeen } from '../state/nudges';
import { setSelectedStage, useProgress } from '../state/progress';
import { useWordbook } from '../state/wordbook';

export function HomePage() {
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<CatalogLesson[]>(() => getCatalogSync());
  const [cacheBytes, setCacheBytes] = useState(0);
  const progress = useProgress();
  const wordbook = useWordbook();
  const recordings = useRecordings();
  const wm = useWalkman();
  const { user } = useAuth();
  const nudgeSeen = useNudgeSeen('login');

  useEffect(() => {
    void loadCatalog().then(setCatalog);
    void getCacheStats().then((s) => setCacheBytes(s.bytes));
    void refreshRecordings();
  }, []);

  const contentRev = useContentRev();
  useEffect(() => {
    if (contentRev) void loadCatalog().then(setCatalog);
  }, [contentRev]);

  const byStage = useMemo(() => lessonsByStage(catalog), [catalog]);
  const savedCount = Object.keys(wordbook).length;
  const clipCount = recordings.items.length;
  const completedCount = Object.keys(progress.completed).length;
  const showLoginNudge = !user && !nudgeSeen && completedCount >= LOGIN_NUDGE_AFTER;

  const currentStageId: Stage['id'] = useMemo(() => {
    const last = progress.lastLessonId ? catalog.find((l) => l.id === progress.lastLessonId) : undefined;
    if (last) return last.stage;
    const first = STAGES.find((s) => byStage[s.id].length > 0);
    return first ? first.id : 1;
  }, [progress.lastLessonId, catalog, byStage]);

  const selectedStageId: Stage['id'] =
    progress.selectedStage === 1 ||
    progress.selectedStage === 2 ||
    progress.selectedStage === 3 ||
    progress.selectedStage === 4
      ? progress.selectedStage
      : currentStageId;

  const stage = STAGES.find((s) => s.id === selectedStageId) ?? STAGES[0];
  const stageLessons = byStage[stage.id];
  const stageCompleted = stageLessons.filter((l) => progress.completed[l.id]).length;
  const stagePct = stageLessons.length > 0 ? Math.round((stageCompleted / stageLessons.length) * 100) : 0;

  const resumeLesson = useMemo(() => {
    if (progress.lastLessonId) {
      const hit = catalog.find((l) => l.id === progress.lastLessonId);
      if (hit) return hit;
    }
    return stageLessons[0] ?? catalog[0];
  }, [progress.lastLessonId, catalog, stageLessons]);

  const wmActive = wm.playing && !wm.paused;

  return (
    <div className="page-wrap">
      <header className="top-bar">
        <div className="top-bar-left">
          <button type="button" className="icon-btn" onClick={() => navigate('/wordbook')}>
            <Bookmark size={16} />
            生词本
            {savedCount > 0 ? <span className="badge-count">{savedCount}</span> : null}
          </button>
          {recordingSupported() ? (
            <button type="button" className="icon-btn" onClick={() => navigate('/recordings')}>
              <Mic size={16} />
              录音
              {clipCount > 0 ? <span className="badge-count">{clipCount}</span> : null}
            </button>
          ) : null}
        </div>
        <div className="top-bar-actions">
          <button
            type="button"
            className={`icon-btn ${user ? 'active' : ''}`}
            onClick={() => navigate('/account')}
            aria-label="账号与云同步"
          >
            <User size={16} />
            {user ? '已同步' : '登录'}
          </button>
        </div>
      </header>

      <section className="hero">
        <div>
          <div className="hero-wordmark">
            <h1 className="hero-brand">榴莲英语</h1>
            <Leaf size={18} className="hero-leaf" />
          </div>
          <div className="hero-brand-en">DURIAN ENGLISH</div>
          <p className="hero-story">内容要新，方法要硬。</p>
        </div>
        <img className="hero-mascot" src="/assets/mascot.png" alt="榴莲英语吉祥物" />
      </section>

      {resumeLesson ? (
        <div style={{ marginBottom: 14 }}>
          <ChunkyButton variant="yellow" onClick={() => navigate(`/lesson/${resumeLesson.id}`)}>
            <Play size={18} fill="currentColor" />
            {progress.lastLessonId ? `继续学习 · ${splitScene(resumeLesson.scene).place}` : '开始第一课'}
          </ChunkyButton>
        </div>
      ) : null}

      {showLoginNudge ? (
        <div className="card" style={{ marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ fontSize: 14 }}>
            <strong>已学完 {completedCount} 课</strong>，登录可跨设备同步进度与生词本。
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="icon-btn active"
              onClick={() => {
                markNudgeSeen('login');
                navigate('/account');
              }}
            >
              去登录
            </button>
            <button type="button" className="icon-btn" onClick={() => markNudgeSeen('login')}>
              暂不
            </button>
          </div>
        </div>
      ) : null}

      <section className="stairs" aria-label="四阶课程选择">
        {STAGES.map((st) => {
          const count = byStage[st.id].length;
          const selected = st.id === selectedStageId;
          const height = 74 + (st.id - 1) * 10;
          return (
            <button
              key={st.id}
              type="button"
              className="stair-col"
              aria-pressed={selected}
              onClick={() => setSelectedStage(st.id)}
            >
              <div className="stair-top">
                {selected ? (
                  <img
                    src="/assets/mascot.png"
                    alt=""
                    className={`stair-mascot ${wmActive ? 'floating' : ''}`}
                  />
                ) : null}
              </div>
              <div className={`stair-block ${selected ? 'selected' : ''}`} style={{ height }}>
                <span className="stair-name">{st.name}</span>
                <span className="stair-level">{st.level}</span>
                <span className="stair-count">{count > 0 ? `${count} 课` : '筹备中'}</span>
              </div>
            </button>
          );
        })}
      </section>

      <section className="card stage-card">
        <div className="stage-top">
          <h2 className="stage-title">
            {stage.id === currentStageId ? '你在' : ''}
            {stage.name} · {stage.level}
          </h2>
          <span className="stage-bench">{stage.benchmark}</span>
        </div>
        <div className="progress-row">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${Math.max(stagePct, stageLessons.length > 0 ? 3 : 0)}%` }} />
          </div>
          <span className="progress-text">
            {stageLessons.length > 0 ? `${stageCompleted} / ${stageLessons.length} 课` : '筹备中'}
          </span>
        </div>
        <div className="fact-row">
          <span className="fact-chip">词汇 {stage.vocab}</span>
          <span className="fact-chip">已上线 {stageLessons.length} 课</span>
        </div>
        <p className="stage-outcome">{stage.outcome}</p>
      </section>

      <section className="lesson-list" aria-label="本阶课程列表">
        {stageLessons.map((lesson, idx) => {
          const done = !!progress.completed[lesson.id];
          const learning = !done && progress.lastLessonId === lesson.id;
          const { place, event } = splitScene(lesson.scene);
          return (
            <button
              key={lesson.id}
              type="button"
              className={`lesson-row ${learning ? 'learning' : ''}`}
              onClick={() => navigate(`/lesson/${lesson.id}`)}
            >
              <div className={`lesson-lead ${done ? 'done' : ''}`}>
                {done ? <Check size={18} strokeWidth={3} /> : idx + 1}
              </div>
              <div className="lesson-body">
                <div className="lesson-title">{place}</div>
                {event ? <div className="lesson-sub">{event}</div> : null}
              </div>
              <span className="lesson-dur">{formatMinutes(lesson.durationMs)}</span>
            </button>
          );
        })}
      </section>

      <footer style={{ marginTop: 28, textAlign: 'center' }}>
        {cacheBytes > 0 ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 8 }} className="muted-text">
            <CloudDownload size={15} />
            离线音频 {formatBytes(cacheBytes)}
            <button
              type="button"
              className="icon-btn"
              style={{ height: 28, fontSize: 12 }}
              onClick={() => void clearAudioCache().then(() => setCacheBytes(0))}
            >
              清除
            </button>
          </div>
        ) : null}
        {recordingSupported() && clipCount > 0 ? (
          <div style={{ marginBottom: 8 }}>
            <button type="button" className="muted-text" onClick={() => navigate('/recordings')}>
              我的录音 {clipCount} 句 · {formatBytes(recordings.totalBytes)} · 管理
            </button>
          </div>
        ) : null}
        <nav className="footer-links">
          {!isNativeShell() ? <Link to="/download">下载 iOS / Android</Link> : null}
          <Link to="/about">关于</Link>
          <Link to="/privacy">隐私政策</Link>
        </nav>
        <p className="muted-text" style={{ marginTop: 10, fontSize: 12 }}>
          榴莲英语 v2.0 · {BUILT_AT}
        </p>
      </footer>

      <WalkmanBar />
    </div>
  );
}
