import { ArrowLeft, BookOpen, Trash2, Volume2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { speakEnglishWord } from '../audio/audioEngine';
import { ChunkyButton } from '../components/ChunkyButton';
import { loadWordDict, lookupWordSync } from '../content/store';
import { removeWord, sortedWords, useWordbook } from '../state/wordbook';

export function WordbookPage() {
  const navigate = useNavigate();
  const book = useWordbook();
  const list = sortedWords(book);
  const [reviewIdx, setReviewIdx] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    void loadWordDict();
  }, []);

  if (reviewIdx !== null && list[reviewIdx]) {
    const item = list[reviewIdx];
    const gloss = lookupWordSync(item.word)?.gloss ?? '';
    return (
      <div className="page-wrap no-bottom-dock">
        <header className="top-bar">
          <button type="button" className="icon-btn" onClick={() => setReviewIdx(null)}>
            <ArrowLeft size={16} /> 生词本
          </button>
          <span className="muted-text">
            {reviewIdx + 1} / {list.length}
          </span>
        </header>

        <section className="card" style={{ marginTop: 12, textAlign: 'center' }}>
          <div style={{ fontSize: 32, fontWeight: 900, marginBottom: 8 }}>{item.surface}</div>
          <button type="button" className="icon-btn" onClick={() => speakEnglishWord(item.word)}>
            <Volume2 size={16} /> 朗读
          </button>
          <p style={{ marginTop: 16, fontSize: 18, fontWeight: 600 }}>{item.sentence}</p>
          {revealed ? (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--durian-cream-edge)' }}>
              {gloss ? <p style={{ fontSize: 20, fontWeight: 800, margin: '0 0 6px' }}>{gloss}</p> : null}
              {item.zh ? <p className="muted-text" style={{ margin: 0 }}>{item.zh}</p> : null}
            </div>
          ) : null}
        </section>

        <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
          {!revealed ? (
            <ChunkyButton variant="yellow" onClick={() => setRevealed(true)}>
              显示释义
            </ChunkyButton>
          ) : (
            <ChunkyButton
              variant="green"
              onClick={() => {
                setRevealed(false);
                if (reviewIdx + 1 < list.length) setReviewIdx(reviewIdx + 1);
                else setReviewIdx(null);
              }}
            >
              {reviewIdx + 1 < list.length ? '下一个' : '完成复习'}
            </ChunkyButton>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="page-wrap no-bottom-dock">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 首页
        </button>
        <strong>生词本 ({list.length})</strong>
        {list.length > 0 ? (
          <button
            type="button"
            className="icon-btn active"
            onClick={() => {
              setRevealed(false);
              setReviewIdx(0);
            }}
          >
            <BookOpen size={16} /> 复习
          </button>
        ) : (
          <span />
        )}
      </header>

      {list.length === 0 ? (
        <section className="card" style={{ textAlign: 'center', marginTop: 20 }}>
          <p style={{ margin: '0 0 12px' }}>在课文里长按或双击单词，查看释义后会自动收进生词本。</p>
          <ChunkyButton variant="yellow" onClick={() => navigate('/')}>
            去学第一课 →
          </ChunkyButton>
        </section>
      ) : (
        <div className="lesson-list">
          {list.map((w) => {
            const gloss = lookupWordSync(w.word)?.gloss;
            return (
              <div key={w.word} className="card" style={{ padding: 14 }}>
                <div className="top-bar" style={{ marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 20 }}>{w.word}</strong>
                    {gloss ? <span className="muted-text">{gloss}</span> : null}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="icon-btn" onClick={() => speakEnglishWord(w.word)}>
                      <Volume2 size={15} />
                    </button>
                    <button type="button" className="icon-btn" onClick={() => removeWord(w.word)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
                <p style={{ margin: 0, fontSize: 15 }}>{w.sentence}</p>
                {w.zh ? <p className="muted-text" style={{ margin: '4px 0 0' }}>{w.zh}</p> : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
