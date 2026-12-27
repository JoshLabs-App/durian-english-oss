import { ArrowLeft, Moon, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  lessonDur,
  MODE_NAME,
  PASS_NAME,
  passDur,
  useWalkman,
  WALKMAN_RATES,
  walkmanNext,
  walkmanPlayAt,
  walkmanPrev,
  walkmanSeek,
  walkmanSetMode,
  walkmanSetRate,
  walkmanSetSleep,
  walkmanToggle,
  type SleepOption,
  type WalkmanMode,
} from '../audio/walkman';
import { TriSlider } from '../components/TriSlider';
import { formatTime } from '../content/lessonInfo';

const MODES: WalkmanMode[] = ['bi', 'en', 'x3'];
const SLEEP_PRESETS: { label: string; value: () => SleepOption }[] = [
  { label: '关', value: () => null },
  { label: '本课播完', value: () => ({ kind: 'lesson' }) },
  { label: '15分', value: () => ({ kind: 'min', min: 15, until: Date.now() + 15 * 60000 }) },
  { label: '30分', value: () => ({ kind: 'min', min: 30, until: Date.now() + 30 * 60000 }) },
];

export function WalkmanPage() {
  const navigate = useNavigate();
  const wm = useWalkman();
  const cur = wm.lessons[wm.idx];
  const isPlaying = wm.playing && !wm.paused;
  const dur = cur ? passDur(cur, wm.mode, wm.pass) : 1;

  return (
    <div className="page-wrap no-bottom-dock">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 首页
        </button>
        <strong>随身听</strong>
        <button
          type="button"
          className="icon-btn"
          onClick={() => walkmanSetRate(wm.rate === WALKMAN_RATES[0] ? WALKMAN_RATES[1] : WALKMAN_RATES[0])}
        >
          {wm.rate}x
        </button>
      </header>

      {cur ? (
        <section className="card" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="fact-chip">{cur.no}</span>
            <TriSlider
              options={MODES.map((m) => ({ value: m, label: MODE_NAME[m] }))}
              value={wm.mode}
              onChange={(m) => void walkmanSetMode(m)}
            />
          </div>
          <h1 style={{ margin: '6px 0 4px', fontSize: 24, fontWeight: 900 }}>{cur.name}</h1>
          <div className="muted-text" style={{ marginBottom: 12 }}>
            {wm.mode === 'x3' ? PASS_NAME.x3[wm.pass] : MODE_NAME[wm.mode]} · 共 {formatTime(lessonDur(cur, wm.mode))}
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(1, Math.floor(dur))}
            value={Math.min(dur, wm.time)}
            onChange={(e) => void walkmanSeek(Number(e.target.value))}
            style={{ width: '100%' }}
            aria-label="播放进度"
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }} className="muted-text">
            <span>{formatTime(wm.time)}</span>
            <span>{formatTime(dur)}</span>
          </div>

          {wm.error ? (
            <p className="danger-text" style={{ fontSize: 13, margin: '8px 0 0' }}>
              {wm.error}
            </p>
          ) : null}

          <div className="player-controls" style={{ marginTop: 14 }}>
            <button type="button" className="round-btn" aria-label="上一课" onClick={() => void walkmanPrev()}>
              <SkipBack size={20} />
            </button>
            <button
              type="button"
              className="round-btn big green"
              aria-label={isPlaying ? '暂停' : '播放'}
              onClick={() => void walkmanToggle()}
            >
              {isPlaying ? <Pause size={26} /> : <Play size={26} fill="currentColor" />}
            </button>
            <button type="button" className="round-btn" aria-label="下一课" onClick={() => void walkmanNext()}>
              <SkipForward size={20} />
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 14, flexWrap: 'wrap' }}>
            <Moon size={15} />
            <span className="muted-text">定时：</span>
            {SLEEP_PRESETS.map((p) => {
              const active =
                (p.label === '关' && wm.sleep === null) ||
                (p.label === '本课播完' && wm.sleep?.kind === 'lesson') ||
                (wm.sleep?.kind === 'min' && p.label === `${wm.sleep.min}分`);
              return (
                <button
                  key={p.label}
                  type="button"
                  className={`icon-btn ${active ? 'active' : ''}`}
                  style={{ height: 30, fontSize: 12 }}
                  onClick={() => void walkmanSetSleep(p.value())}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="lesson-list">
        {wm.lessons.map((l, i) => {
          const active = i === wm.idx;
          return (
            <button
              key={l.id}
              type="button"
              className="lesson-row"
              style={active ? { borderLeftWidth: 4, borderLeftColor: 'var(--durian-green)' } : undefined}
              onClick={() => void walkmanPlayAt(i, 0, 0)}
            >
              <div className="lesson-lead" style={active ? { color: 'var(--durian-green)' } : undefined}>
                {active ? '▶' : i + 1}
              </div>
              <div className="lesson-body">
                <div className="lesson-title" style={active ? { color: 'var(--durian-green-deep)' } : undefined}>
                  {l.no} · {l.name}
                </div>
              </div>
              <span className="lesson-dur">{formatTime(lessonDur(l, wm.mode))}</span>
            </button>
          );
        })}
      </section>
    </div>
  );
}
