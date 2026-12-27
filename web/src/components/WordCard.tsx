import { Bookmark, Volume2, X } from 'lucide-react';
import { speakEnglishWord } from '../audio/audioEngine';
import { isSaved, toggleWord, useWordbook } from '../state/wordbook';

export interface WordCardData {
  word: string;
  surface: string;
  gloss: string;
  sentence: string;
  zh?: string;
  lessonId: string;
}

export function WordCard({ data, onClose }: { data: WordCardData | null; onClose: () => void }) {
  useWordbook();
  if (!data) return null;
  const saved = isSaved(data.word);

  return (
    <div className="modal-backdrop" data-durian-modal="open" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="top-bar" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong style={{ fontSize: 26 }}>{data.word}</strong>
            <button
              type="button"
              className="icon-btn"
              aria-label="朗读单词"
              onClick={() => speakEnglishWord(data.word)}
            >
              <Volume2 size={18} />
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`icon-btn ${saved ? 'active' : ''}`}
              onClick={() =>
                toggleWord({
                  word: data.word,
                  surface: data.surface,
                  sentence: data.sentence,
                  zh: data.zh,
                  lessonId: data.lessonId,
                })
              }
            >
              <Bookmark size={16} />
              {saved ? '已收生词本' : '加入生词本'}
            </button>
            <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>
        <p style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>{data.gloss}</p>
        <div className="card" style={{ padding: 12 }}>
          <p style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{data.sentence}</p>
          {data.zh ? <p style={{ margin: '4px 0 0', fontSize: 14 }} className="muted-text">{data.zh}</p> : null}
        </div>
      </div>
    </div>
  );
}
