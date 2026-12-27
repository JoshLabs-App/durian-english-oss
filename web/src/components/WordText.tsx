import { useRef } from 'react';
import { lookupWordSync } from '../content/store';

export function WordText({
  text,
  emphasis,
  fontSizePx,
  onWordSelect,
}: {
  text: string;
  emphasis?: boolean;
  fontSizePx: number;
  onWordSelect: (word: string) => void;
}) {
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tokens = text.split(/([A-Za-z']+)/g);

  const clearTimer = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  return (
    <p
      className={`sentence-en ${emphasis ? 'emphasis' : ''}`}
      style={{ fontSize: `${fontSizePx}px`, lineHeight: 1.48 }}
    >
      {tokens.map((tok, i) => {
        if (!/^[A-Za-z']+$/.test(tok)) return <span key={i}>{tok}</span>;
        return (
          <span
            key={i}
            className="word-token"
            onPointerDown={() => {
              clearTimer();
              pressTimer.current = setTimeout(() => {
                if (lookupWordSync(tok)) onWordSelect(tok);
              }, 380);
            }}
            onPointerUp={clearTimer}
            onPointerLeave={clearTimer}
            onPointerCancel={clearTimer}
            onContextMenu={(e) => {
              if (lookupWordSync(tok)) {
                e.preventDefault();
                onWordSelect(tok);
              }
            }}
            onDoubleClick={(e) => {
              if (lookupWordSync(tok)) {
                e.stopPropagation();
                onWordSelect(tok);
              }
            }}
          >
            {tok}
          </span>
        );
      })}
    </p>
  );
}
