import { Headphones, Pause, Play } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { MODE_NAME, PASS_NAME, useWalkman, walkmanToggle } from '../audio/walkman';

export function WalkmanBar() {
  const navigate = useNavigate();
  const wm = useWalkman();
  const cur = wm.lessons[wm.idx];
  if (!cur) return null;
  const isPlaying = wm.playing && !wm.paused;
  const passLabel = wm.mode === 'x3' ? PASS_NAME.x3[wm.pass] : MODE_NAME[wm.mode];

  return (
    <div className="walkman-bar">
      <div className="walkman-bar-inner">
        <button
          type="button"
          onClick={() => navigate('/walkman')}
          style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, textAlign: 'left' }}
        >
          <span className="icon-btn active" style={{ width: 38, padding: 0 }}>
            <Headphones size={18} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              随身听 · {cur.no} {cur.name}
            </div>
            <div className="muted-text" style={{ fontSize: 12 }}>
              {passLabel} · {wm.rate}x{wm.sleep ? ' · 已设定时' : ''}
            </div>
          </div>
        </button>
        <button
          type="button"
          className="round-btn"
          aria-label={isPlaying ? '暂停随身听' : '播放随身听'}
          onClick={() => void walkmanToggle()}
          style={{ width: 42, height: 42 }}
        >
          {isPlaying ? <Pause size={18} /> : <Play size={18} />}
        </button>
      </div>
    </div>
  );
}
