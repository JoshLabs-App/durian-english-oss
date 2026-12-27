import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Mic,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { audioEngine, speakEnglishWord } from '../audio/audioEngine';
import { downloadLessonAudio, getCachedLessonMap } from '../audio/offlineCache';
import {
  deleteRecording,
  getRecordingUri,
  recKey,
  recordingSupported,
  refreshRecordings,
  requestMicPermission,
  startRecording,
  stopRecording,
  useRecordings,
} from '../audio/recordings';
import { isNativeShell, type QueueItem } from '../bridge/native';
import { ChunkyButton } from '../components/ChunkyButton';
import { SpeakerAvatar } from '../components/SpeakerAvatar';
import { TriSlider } from '../components/TriSlider';
import { WordCard, type WordCardData } from '../components/WordCard';
import { WordText } from '../components/WordText';
import {
  formatMinutes,
  fullTimeline,
  lessonAudioKeys,
  lessonDurationMs,
  lessonMediaUrl,
  paceLabel,
  partIndexAt,
  pickRightSpeaker,
  sentenceParts,
  splitScene,
} from '../content/lessonInfo';
import { getCatalogSync, loadCatalog, loadLesson, loadWordDict, lookupWordSync } from '../content/store';
import { useContentRev } from '../content/packWatch';
import { allSentences, type CatalogLesson, type Lesson } from '../content/types';
import {
  clampTextScale,
  RATES,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
  TEXT_SCALE_STEP,
  usePrefs,
  type AfterMode,
  type LangMode,
} from '../state/prefs';
import { getPosition, markLessonCompleted, markLessonOpened, markPosition } from '../state/progress';
import { addWord } from '../state/wordbook';

const LANG_CYCLE: LangMode[] = ['en', 'both', 'zh'];
const LANG_LABEL: Record<LangMode, string> = { en: '英', both: '双', zh: '中' };
const AFTER_CYCLE: AfterMode[] = ['stop', 'loop', 'next'];
const AFTER_LABEL: Record<AfterMode, string> = { stop: '停下', loop: '重复', next: '下一课' };
const RECORD_GAP_SCALE = 1.5;

export function LessonPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [catalog, setCatalog] = useState<CatalogLesson[]>(() => getCatalogSync());
  const [prefs, setPrefs] = usePrefs();
  const recordings = useRecordings();
  const [cursor, setCursor] = useState(0);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playingPart, setPlayingPart] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [playingMineId, setPlayingMineId] = useState<string | null>(null);
  const [wordCard, setWordCard] = useState<WordCardData | null>(null);
  const [cachedMap, setCachedMap] = useState<Record<string, string>>({});
  const [downloading, setDownloading] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const shadowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef<{ items: { sentenceIdx: number; lang: 'en' | 'zh' }[]; active: boolean }>({
    items: [],
    active: false,
  });

  useEffect(() => {
    void loadCatalog().then(setCatalog);
    void loadWordDict();
    void refreshRecordings();
  }, []);

  const contentRev = useContentRev();
  useEffect(() => {
    if (contentRev) {
      void loadCatalog().then(setCatalog);
      void loadWordDict();
    }
  }, [contentRev]);

  useEffect(() => {
    let alive = true;
    setLesson(null);
    setPlayingId(null);
    setIsPlaying(false);
    void audioEngine.stop();
    void loadLesson(id).then((data) => {
      if (!alive || !data) return;
      setLesson(data);
      markLessonOpened(data.id);
      setCursor(Math.min(getPosition(data.id), Math.max(0, allSentences(data).length - 1)));
      void getCachedLessonMap(data).then((m) => {
        if (alive) setCachedMap(m);
      });
    });
    return () => {
      alive = false;
      if (shadowTimer.current) clearTimeout(shadowTimer.current);
      void stopRecording();
      void audioEngine.stop();
    };
  }, [id]);

  const sentences = useMemo(() => (lesson ? allSentences(lesson) : []), [lesson]);
  const timeline = useMemo(() => (lesson ? fullTimeline(lesson) : []), [lesson]);
  const rightSpeaker = useMemo(() => (lesson ? pickRightSpeaker(lesson) : null), [lesson]);
  const canContinuous = !!lesson?.audio_full && timeline.length > 0 && prefs.speech === 'en' && !prefs.shadowing;

  const { prevLesson, nextLesson, stageOrder } = useMemo(() => {
    if (!lesson || !catalog.length) return { prevLesson: null, nextLesson: null, stageOrder: 1 };
    const sameStage = catalog.filter((c) => c.stage === Number(lesson.stage || 1));
    const idx = sameStage.findIndex((c) => c.id === lesson.id);
    return {
      prevLesson: idx > 0 ? sameStage[idx - 1] : null,
      nextLesson: idx >= 0 && idx + 1 < sameStage.length ? sameStage[idx + 1] : null,
      stageOrder: idx >= 0 ? idx + 1 : 1,
    };
  }, [lesson, catalog]);

  const clearTimers = useCallback(() => {
    if (shadowTimer.current) {
      clearTimeout(shadowTimer.current);
      shadowTimer.current = null;
    }
  }, []);

  const stopAll = useCallback(async () => {
    clearTimers();
    seqRef.current.active = false;
    if (isRecording) {
      await stopRecording();
      setIsRecording(false);
    }
    setIsPlaying(false);
    setPlayingId(null);
    setPlayingMineId(null);
    await audioEngine.stop();
  }, [clearTimers, isRecording]);

  const playFrom = useCallback(
    async (startIdx: number) => {
      if (!lesson || !sentences.length) return;
      clearTimers();
      if (isRecording) {
        await stopRecording();
        setIsRecording(false);
      }
      setPlayingMineId(null);
      setStatusNotice(null);

      const safeIdx = Math.max(0, Math.min(startIdx, sentences.length - 1));
      setCursor(safeIdx);
      markPosition(lesson.id, safeIdx);

      const { place } = splitScene(lesson.scene);
      await audioEngine.setNowPlaying({
        title: place,
        artist: `榴莲英语 · 第 ${stageOrder} 课`,
        album: '榴莲英语',
        skip: false,
        seek: true,
      });

      if (canContinuous) {
        seqRef.current.active = false;
        const fullKey = `${lesson.id}/${lesson.audio_full}`;
        const span = timeline[safeIdx];
        setIsPlaying(true);
        setPlayingId(sentences[safeIdx].id);
        await audioEngine.load({
          owner: 'lesson',
          items: [{ id: lesson.id, uri: lessonMediaUrl(fullKey), localPath: cachedMap[fullKey], title: place }],
          index: 0,
          position: (span?.startMs ?? 0) / 1000,
          rate: prefs.rate,
          repeatOne: prefs.after === 'loop',
          autoplay: true,
        });
        return;
      }

      // 逐句路径（朗读=双/中 或 开启跟读）
      const qItems: QueueItem[] = [];
      const meta: { sentenceIdx: number; lang: 'en' | 'zh' }[] = [];
      for (let i = safeIdx; i < sentences.length; i++) {
        const s = sentences[i];
        if ((prefs.speech === 'en' || prefs.speech === 'both') && s.audio && s.duration_ms > 0) {
          const k = `${lesson.id}/${s.audio}`;
          qItems.push({ id: `${s.id}:en`, uri: lessonMediaUrl(k), localPath: cachedMap[k], title: place });
          meta.push({ sentenceIdx: i, lang: 'en' });
        }
        if ((prefs.speech === 'zh' || prefs.speech === 'both') && s.audio_zh) {
          const k = `${lesson.id}/${s.audio_zh}`;
          qItems.push({ id: `${s.id}:zh`, uri: lessonMediaUrl(k), localPath: cachedMap[k], title: place });
          meta.push({ sentenceIdx: i, lang: 'zh' });
        }
      }
      if (!qItems.length) {
        setStatusNotice('本课当前朗读模式暂无音频');
        return;
      }
      seqRef.current = { items: meta, active: true };
      setIsPlaying(true);
      setPlayingId(sentences[safeIdx].id);

      await audioEngine.load({
        owner: 'lesson',
        items: qItems,
        index: 0,
        position: 0,
        rate: prefs.rate,
        repeatOne: false,
        stopAfter: prefs.shadowing ? 0 : null,
        autoplay: true,
      });
    },
    [lesson, sentences, timeline, canContinuous, cachedMap, prefs, stageOrder, clearTimers, isRecording],
  );

  // 订阅音频引擎状态
  useEffect(() => {
    if (!lesson) return;
    const unsubs = [
      audioEngine.on('audio.status', (s) => {
        if (s.owner === 'clip') {
          if (!s.wantPlaying && !s.playing) setPlayingMineId(null);
          return;
        }
        if (s.owner !== 'lesson') return;
        setIsPlaying(s.wantPlaying);
        if (canContinuous && timeline.length) {
          const posMs = s.position * 1000;
          let found = 0;
          for (let i = 0; i < timeline.length; i++) {
            if (posMs >= timeline[i].startMs - 80) found = i;
          }
          const sent = sentences[found];
          if (sent) {
            setCursor(found);
            setPlayingId(sent.id);
            setPlayingPart(partIndexAt(sent, Math.max(0, posMs - timeline[found].startMs)));
            markPosition(lesson.id, found);
          }
        } else if (seqRef.current.active) {
          const item = seqRef.current.items[s.index];
          if (item) {
            const sent = sentences[item.sentenceIdx];
            setCursor(item.sentenceIdx);
            setPlayingId(sent.id);
            setPlayingPart(0);
            markPosition(lesson.id, item.sentenceIdx);
          }
        }
      }),
      audioEngine.on('audio.queueEnd', (ev) => {
        if (ev.owner === 'clip') {
          setPlayingMineId(null);
          return;
        }
        if (ev.owner !== 'lesson') return;
        if (ev.reason === 'stopAfter' && prefs.shadowing && seqRef.current.active) {
          // 跟读：每句放完留空白并自动录音
          const curItem = seqRef.current.items[ev.index];
          const sent = curItem ? sentences[curItem.sentenceIdx] : null;
          const gapMs = Math.max(
            1200,
            Math.round(((sent?.duration_ms || 2500) / prefs.rate) * (prefs.record && recordingSupported() ? RECORD_GAP_SCALE : 1)),
          );
          const shouldRecord = !!sent && prefs.record && recordingSupported();
          if (shouldRecord && sent) {
            void requestMicPermission().then((ok) => {
              if (!ok) return;
              void startRecording(lesson.id, sent.id).then((started) => {
                if (started) setIsRecording(true);
              });
            });
          }
          shadowTimer.current = setTimeout(() => {
            void (async () => {
              if (shouldRecord) {
                await stopRecording();
                setIsRecording(false);
              }
              const nextIdx = ev.index + 1;
              if (nextIdx < seqRef.current.items.length) {
                await audioEngine.setStopAfter(nextIdx);
                await audioEngine.skipTo(nextIdx);
                await audioEngine.play();
              } else {
                markLessonCompleted(lesson.id);
                setIsPlaying(false);
                setPlayingId(null);
              }
            })();
          }, gapMs);
          return;
        }
        markLessonCompleted(lesson.id);
        setIsPlaying(false);
        setPlayingId(null);
        if (prefs.after === 'loop') {
          void playFrom(0);
        } else if (prefs.after === 'next' && nextLesson) {
          navigate(`/lesson/${nextLesson.id}`);
        }
      }),
      audioEngine.on('audio.ownerChanged', (ev) => {
        if (ev.previous === 'lesson') {
          setIsPlaying(false);
          setPlayingId(null);
        }
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, [lesson, canContinuous, timeline, sentences, prefs, nextLesson, navigate, playFrom]);

  const handleTogglePlay = async () => {
    if (isPlaying) {
      await stopAll();
    } else {
      await playFrom(cursor);
    }
  };

  const handleWordSelect = (word: string, sentenceEn: string, zh?: string) => {
    if (!lesson) return;
    const hit = lookupWordSync(word);
    if (!hit) return;
    speakEnglishWord(hit.key);
    addWord({ word: hit.key, surface: word, sentence: sentenceEn, zh, lessonId: lesson.id });
    setWordCard({ word: hit.key, surface: word, gloss: hit.gloss, sentence: sentenceEn, zh, lessonId: lesson.id });
  };

  const handlePlayMine = async (sentenceId: string) => {
    if (!lesson) return;
    if (playingMineId === sentenceId) {
      setPlayingMineId(null);
      await audioEngine.stop();
      return;
    }
    const uri = await getRecordingUri(lesson.id, sentenceId);
    if (!uri) return;
    await stopAll();
    setPlayingMineId(sentenceId);
    await audioEngine.load({
      owner: 'clip',
      items: [{ id: sentenceId, uri, localPath: uri, title: '我的录音' }],
      index: 0,
      autoplay: true,
    });
  };

  const handleManualRecord = async () => {
    if (!lesson || !sentences[cursor]) return;
    if (!recordingSupported()) {
      setStatusNotice('浏览器暂不支持本机永久录音，请使用 iOS / Android App');
      return;
    }
    if (isRecording) {
      await stopRecording();
      setIsRecording(false);
      return;
    }
    await stopAll();
    const ok = await requestMicPermission();
    if (!ok) {
      setStatusNotice('请先开启麦克风权限');
      return;
    }
    const started = await startRecording(lesson.id, sentences[cursor].id);
    if (started) setIsRecording(true);
  };

  const handleDownloadOffline = async () => {
    if (!lesson || downloading) return;
    setDownloading(true);
    try {
      await downloadLessonAudio(lesson);
      const map = await getCachedLessonMap(lesson);
      setCachedMap(map);
    } finally {
      setDownloading(false);
    }
  };

  if (!lesson) {
    return (
      <div className="page-wrap no-bottom-dock">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 返回
        </button>
        <p className="muted-text" style={{ marginTop: 24 }}>正在加载课文…</p>
      </div>
    );
  }

  const { place, event } = splitScene(lesson.scene);
  const allKeys = lessonAudioKeys(lesson);
  const offlineReady = allKeys.length > 0 && allKeys.every((k) => !!cachedMap[k]);
  const currentSent = sentences[cursor];
  const hasCurrentRec = currentSent ? !!recordings.byKey[recKey(lesson.id, currentSent.id)] : false;

  return (
    <div className="page-wrap">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 课程
        </button>
        <button
          type="button"
          className={`icon-btn ${prefs.panelOpen ? 'active' : ''}`}
          onClick={() => setPrefs({ panelOpen: !prefs.panelOpen })}
          aria-label="展开偏好设置"
        >
          <SlidersHorizontal size={16} />
          偏好
        </button>
      </header>

      <section className="lesson-header">
        <h1 className="lesson-h1">{place}</h1>
        {event ? <p className="lesson-h2">{event}</p> : null}
        <div className="lesson-meta">
          第 {stageOrder} 课 · {formatMinutes(lessonDurationMs(lesson))} · {paceLabel(lesson.audio_wpm)}
        </div>
      </section>

      {lesson.target_words?.length ? (
        <div className="target-words-strip" aria-label="本课目标生词">
          {lesson.target_words.map((w) => (
            <button
              key={w}
              type="button"
              className="word-chip"
              onClick={() => handleWordSelect(w, sentences[0]?.text || w, sentences[0]?.zh)}
            >
              {w}
            </button>
          ))}
        </div>
      ) : null}

      {prefs.panelOpen ? (
        <section className="card" style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="top-bar" style={{ marginBottom: 0 }}>
            <strong>显示</strong>
            <TriSlider
              options={[
                { value: 'en', label: '英' },
                { value: 'both', label: '双' },
                { value: 'zh', label: '中' },
              ]}
              value={prefs.display}
              onChange={(display) => setPrefs({ display })}
            />
          </div>
          <div className="top-bar" style={{ marginBottom: 0 }}>
            <strong>朗读</strong>
            <TriSlider
              options={[
                { value: 'en', label: '英' },
                { value: 'both', label: '双' },
                { value: 'zh', label: '中' },
              ]}
              value={prefs.speech}
              onChange={(speech) => {
                void stopAll();
                setPrefs({ speech });
              }}
            />
          </div>
          <div className="top-bar" style={{ marginBottom: 0 }}>
            <strong>语速</strong>
            <TriSlider
              options={RATES.map((r) => ({ value: r, label: `${r}x` }))}
              value={prefs.rate}
              onChange={(rate) => {
                setPrefs({ rate });
                if (isPlaying) void audioEngine.setRate(rate);
              }}
            />
          </div>
          <div className="top-bar" style={{ marginBottom: 0 }}>
            <strong>字号</strong>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="icon-btn"
                disabled={prefs.textScale <= TEXT_SCALE_MIN}
                onClick={() => setPrefs({ textScale: clampTextScale(prefs.textScale - TEXT_SCALE_STEP) })}
              >
                A−
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={prefs.textScale >= TEXT_SCALE_MAX}
                onClick={() => setPrefs({ textScale: clampTextScale(prefs.textScale + TEXT_SCALE_STEP) })}
              >
                A+
              </button>
            </div>
          </div>
          {isNativeShell() ? (
            <>
              <div className="top-bar" style={{ marginBottom: 0 }}>
                <strong>跟读录音</strong>
                <TriSlider
                  options={[
                    { value: false, label: '不录' },
                    { value: true, label: '录音' },
                  ]}
                  value={prefs.record}
                  onChange={(record) => setPrefs({ record })}
                />
              </div>
              <div className="top-bar" style={{ marginBottom: 0 }}>
                <strong>离线音频</strong>
                <button
                  type="button"
                  className={`icon-btn ${offlineReady ? 'active' : ''}`}
                  disabled={downloading || offlineReady}
                  onClick={() => void handleDownloadOffline()}
                >
                  <CloudDownload size={16} />
                  {offlineReady ? '已离线' : downloading ? '下载中…' : '下载本课'}
                </button>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {statusNotice ? (
        <div className="card" style={{ marginBottom: 12, padding: 10, fontSize: 13 }}>
          {statusNotice}
        </div>
      ) : null}

      <section className="sentence-list">
        {lesson.paragraphs.map((para, pIdx) =>
          para.sentences.map((sent, sIdx) => {
            const flatIdx = sentences.findIndex((x) => x.id === sent.id);
            const parts = sentenceParts(sent);
            const active = playingId === sent.id;
            const isCursor = cursor === flatIdx;
            const hasMine = !!recordings.byKey[recKey(lesson.id, sent.id)];
            const minesRight = parts.some((p) => !!p.speaker && p.speaker === rightSpeaker);
            return (
              <div
                key={sent.id}
                className={`sentence-row ${pIdx > 0 && sIdx === 0 ? 'para-start' : ''}`}
                onClick={() => void playFrom(flatIdx)}
              >
                {parts.map((part, i) => {
                  const onRight = !!part.speaker && part.speaker === rightSpeaker;
                  const lit = active && (parts.length < 2 || playingPart === i);
                  const showEn = prefs.display !== 'zh' || !part.zh;
                  const showZh = prefs.display !== 'en' && !!part.zh;
                  return (
                    <div key={i} className={`part-row ${onRight ? 'right' : ''}`}>
                      {part.speaker && !onRight ? <SpeakerAvatar speaker={part.speaker} lessonId={lesson.id} /> : null}
                      <div
                        className={[
                          part.speaker ? 'bubble' : 'narrator',
                          part.speaker ? (onRight ? 'right' : 'left') : '',
                          isCursor && !lit ? 'cursor' : '',
                          lit ? 'active' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {showEn ? (
                          <WordText
                            text={part.en}
                            emphasis={prefs.display === 'en'}
                            fontSizePx={(prefs.display === 'en' ? 23 : 21) * prefs.textScale}
                            onWordSelect={(w) => handleWordSelect(w, part.en, part.zh)}
                          />
                        ) : null}
                        {showZh ? (
                          <p
                            className={`sentence-zh ${prefs.display === 'zh' ? 'primary' : ''}`}
                            style={{ fontSize: `${(prefs.display === 'zh' ? 22 : 15) * prefs.textScale}px` }}
                          >
                            {part.zh}
                          </p>
                        ) : null}
                      </div>
                      {part.speaker && onRight ? <SpeakerAvatar speaker={part.speaker} lessonId={lesson.id} /> : null}
                    </div>
                  );
                })}
                {hasMine ? (
                  <div className={`mine-row ${minesRight ? 'right' : ''}`} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`mine-chip ${playingMineId === sent.id ? 'on' : ''}`}
                      onClick={() => void handlePlayMine(sent.id)}
                    >
                      {playingMineId === sent.id ? <Square size={11} /> : <Play size={11} />}
                      我的
                    </button>
                  </div>
                ) : null}
              </div>
            );
          }),
        )}

        {(lesson.notes?.diff || lesson.notes?.grammar || lesson.notes?.speech) ? (
          <section className="card" style={{ marginTop: 16 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 18 }}>课后笔记</h3>
            {lesson.notes.diff ? <p style={{ margin: '6px 0', fontSize: 15 }}><strong>地道表达：</strong>{lesson.notes.diff}</p> : null}
            {lesson.notes.grammar ? <p style={{ margin: '6px 0', fontSize: 15 }}><strong>语法点：</strong>{lesson.notes.grammar}</p> : null}
            {lesson.notes.speech ? <p style={{ margin: '6px 0', fontSize: 15 }}><strong>语音现象：</strong>{lesson.notes.speech}</p> : null}
          </section>
        ) : null}

        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          {prevLesson ? (
            <ChunkyButton variant="cream" onClick={() => navigate(`/lesson/${prevLesson.id}`)}>
              <ChevronLeft size={18} /> 上一课
            </ChunkyButton>
          ) : null}
          {nextLesson ? (
            <ChunkyButton variant="green" onClick={() => navigate(`/lesson/${nextLesson.id}`)}>
              下一课 <ChevronRight size={18} />
            </ChunkyButton>
          ) : null}
        </div>
      </section>

      <div className="bottom-dock">
        <div className="bottom-dock-inner">
          <div className="status-pills">
            <button
              type="button"
              className="status-pill"
              onClick={() => setPrefs({ display: LANG_CYCLE[(LANG_CYCLE.indexOf(prefs.display) + 1) % 3] })}
            >
              <span className="status-pill-val">{LANG_LABEL[prefs.display]}</span>
              <span className="status-pill-cap">显示</span>
            </button>
            <button
              type="button"
              className="status-pill"
              onClick={() => {
                void stopAll();
                setPrefs({ speech: LANG_CYCLE[(LANG_CYCLE.indexOf(prefs.speech) + 1) % 3] });
              }}
            >
              <span className="status-pill-val">{LANG_LABEL[prefs.speech]}</span>
              <span className="status-pill-cap">朗读</span>
            </button>
            <button
              type="button"
              className="status-pill"
              onClick={() => {
                const nextRate = RATES[(RATES.indexOf(prefs.rate as (typeof RATES)[number]) + 1) % RATES.length];
                setPrefs({ rate: nextRate });
                if (isPlaying) void audioEngine.setRate(nextRate);
              }}
            >
              <span className="status-pill-val">{prefs.rate}x</span>
              <span className="status-pill-cap">语速</span>
            </button>
            <button
              type="button"
              className={`status-pill ${prefs.shadowing ? 'active' : ''}`}
              onClick={() => {
                void stopAll();
                setPrefs({ shadowing: !prefs.shadowing });
              }}
            >
              <span className="status-pill-val">{prefs.shadowing ? '开' : '关'}</span>
              <span className="status-pill-cap">跟读</span>
            </button>
            <button
              type="button"
              className={`status-pill ${prefs.after !== 'stop' ? 'active' : ''}`}
              onClick={() => setPrefs({ after: AFTER_CYCLE[(AFTER_CYCLE.indexOf(prefs.after) + 1) % 3] })}
            >
              <span className="status-pill-val">{AFTER_LABEL[prefs.after]}</span>
              <span className="status-pill-cap">播完</span>
            </button>
          </div>

          {prefs.shadowing ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 8 }}>
              <button
                type="button"
                className={`icon-btn ${isRecording ? 'active' : ''}`}
                onClick={() => void handleManualRecord()}
              >
                <Mic size={15} />
                {isRecording ? '停止录音' : '录这句'}
              </button>
              {hasCurrentRec && currentSent ? (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void handlePlayMine(currentSent.id)}
                  >
                    <Play size={14} /> 听我的
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void deleteRecording(lesson.id, currentSent.id)}
                  >
                    <Trash2 size={14} /> 删这句
                  </button>
                </>
              ) : null}
            </div>
          ) : null}

          <div className="player-controls">
            <span className="muted-text" style={{ minWidth: 52, textAlign: 'center', fontWeight: 700 }}>
              {cursor + 1} / {sentences.length}
            </span>
            <button
              type="button"
              className="round-btn"
              aria-label="上一句"
              onClick={() => void playFrom(Math.max(0, cursor - 1))}
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              className="round-btn big"
              aria-label={isPlaying ? '停止播放' : '播放课文'}
              onClick={() => void handleTogglePlay()}
            >
              {isPlaying ? <Pause size={26} /> : <Play size={26} fill="currentColor" />}
            </button>
            <button
              type="button"
              className="round-btn"
              aria-label="下一句"
              onClick={() => void playFrom(Math.min(sentences.length - 1, cursor + 1))}
            >
              <ChevronRight size={22} />
            </button>
            <span style={{ minWidth: 52 }} />
          </div>
        </div>
      </div>

      <WordCard data={wordCard} onClose={() => setWordCard(null)} />
    </div>
  );
}
