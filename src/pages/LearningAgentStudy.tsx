import { ReviewCloze } from '../components/study/ReviewCloze';
import { translationExercises } from '../services/learningPreparation';
import { LessonAudioPlayer } from '../services/lessonAudioPlayer';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowRight,
  faChevronDown,
  faChevronUp,
  faCircleQuestion,
  faClipboardCheck,
  faCircleExclamation,
  faCircleCheck,
  faCircleXmark,
  faTriangleExclamation,
  faLightbulb,
  faVolumeHigh,
  faArrowRightFromBracket,
} from '@fortawesome/free-solid-svg-icons';
import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { learningAgentService } from '../services/learningAgentService';
import { LearningStudyController } from '../services/learningStudyController';
import type { StudyViewState } from '../services/learningStudyController';
import { gradeLabels, stageLabels } from '../services/learningStudy';
import { accountSession } from '../services/accountSession';
import { useAuthStore } from '../stores/authStore';
import { resolvePreferredAudio, useSettingsStore } from '../stores/settingsStore';
import styles from './LearningAgentStudy.module.css';
import { TranslationFeedback } from '../components/study/TranslationFeedback';
import { TranslationHint } from '../components/study/TranslationHint';

const translationGradePresentation = {
  perfect: { tone: 'correct', icon: faCircleCheck },
  acceptable: { tone: 'correct', icon: faCircleCheck },
  pattern_only: { tone: 'warning', icon: faTriangleExclamation },
  incorrect: { tone: 'incorrect', icon: faCircleXmark },
} as const;

function useExerciseAudio(url: string, step: string) {
  const player = useRef<HTMLAudioElement | null>(null);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const play = () => {
    const audio = player.current;
    if (!audio) return;
    audio.currentTime = 0;
    void audio
      .play()
      .then(() => {
        if (player.current !== audio) return;
        setMessage('');
        setFailed(false);
      })
      .catch((error: unknown) => {
        if (player.current !== audio) return;
        const blocked = error instanceof DOMException && error.name === 'NotAllowedError';
        setMessage(blocked ? '点击播放按钮收听。' : '音频暂时无法播放，可重试或跳过本环节。');
        setFailed(!blocked);
      });
  };
  useEffect(() => {
    setMessage('');
    setFailed(false);
    if (!url) return;
    const audio = new Audio(url);
    player.current = audio;
    audio.onerror = () => {
      setFailed(true);
      setMessage('音频加载失败，可重试或跳过本环节。');
    };
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void audio.play().catch((error: unknown) => {
        if (player.current !== audio) return;
        const blocked = error instanceof DOMException && error.name === 'NotAllowedError';
        setMessage(blocked ? '点击喇叭收听。' : '音频暂时无法播放，可重试或跳过本环节。');
        setFailed(!blocked);
      });
    });
    return () => {
      active = false;
      player.current = null;
      audio.onerror = null;
      audio.pause();
      audio.src = '';
    };
  }, [url, step]);
  return { play, message, failed };
}

function SpeakerButton({ label, onPlay }: { label: string; onPlay: () => void }) {
  return (
    <button type="button" className={styles.speaker} aria-label={label} title={label} onClick={onPlay}>
      <FontAwesomeIcon icon={faVolumeHigh} aria-hidden="true" />
    </button>
  );
}

function useLessonAudio(step: string, ukAudio: string, usAudio: string, sentenceAudio: string) {
  const player = useRef<LessonAudioPlayer | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const audioPlayer = new LessonAudioPlayer(setMessage);
    player.current = audioPlayer;
    let active = true;
    setMessage('');
    // StrictMode's cancelled setup must not start a duplicate sequence.
    void Promise.resolve().then(() => {
      if (active) audioPlayer.playSequence([ukAudio, usAudio, sentenceAudio]);
    });
    return () => {
      active = false;
      audioPlayer.stop();
      if (player.current === audioPlayer) player.current = null;
    };
  }, [step, ukAudio, usAudio, sentenceAudio]);
  function play(url: string) {
    setMessage('');
    player.current?.play(url);
  }
  return { play, message };
}

export default function LearningAgentStudy() {
  const accountVersion = useAuthStore(accountSession.getVersion);
  return <StudyPage key={accountVersion} />;
}

function StudyPage() {
  const navigate = useNavigate();
  const controller = useRef<LearningStudyController | null>(null);
  const root = useRef<HTMLElement>(null);
  const exitDialog = useRef<HTMLDialogElement>(null);
  const [exiting, setExiting] = useState(false);
  const [view, setView] = useState<StudyViewState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [empty, setEmpty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [translationValidation, setTranslationValidation] = useState<string | null>(null);
  const preference = useSettingsStore((state) => state.pronunciationPreference);
  const session = view?.session;
  const word = session?.words[session.currentIndex];
  const currentTopicId = session?.topicIds[session.currentIndex];
  const isReview = currentTopicId !== undefined && Boolean(session?.reviewTopicIds?.includes(currentTopicId));
  const exercises = word ? translationExercises(word) : [];
  const wordResource = currentTopicId === undefined ? undefined : view?.wordResources[currentTopicId];
  const waitingForWord = session?.status !== 'completed' && (session?.status === 'preparing' || !word);
  const exerciseAudio =
    session?.stage === 'spelling' && word
      ? (resolvePreferredAudio(word.details.audioUk, word.details.audioUs, preference) ?? '')
      : session?.stage === 'listening'
        ? (session.listening?.audio ?? '')
        : '';
  const step = `${session?.id}:${session?.currentIndex}:${session?.stage}`;
  const audio = useExerciseAudio(exerciseAudio, `${step}:${view?.spellingRound ?? 0}:${view?.listeningRound ?? 0}`);
  const firstSentence = word?.details.sentences[0];
  const isBasic = session?.status === 'learning' && session.stage === 'basic';
  const lessonAudio = useLessonAudio(
    step,
    isBasic ? (word?.details.audioUk ?? '') : '',
    isBasic ? (word?.details.audioUs ?? '') : '',
    isBasic ? (firstSentence?.audio ?? '') : ''
  );

  useEffect(() => {
    const abort = new AbortController();
    setView(null);
    setLoadError('');
    setEmpty(false);
    void learningAgentService
      .getStudySession(abort.signal)
      .then((envelope) => {
        if (abort.signal.aborted) return;
        if (!envelope.session) {
          setEmpty(true);
          return;
        }
        const client = new LearningStudyController({ ...envelope, session: envelope.session }, setView, sessionStorage);
        controller.current = client;
        client.setVisible(document.visibilityState === 'visible');
        setView(client.snapshot());
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setLoadError(error instanceof Error ? error.message : '学习进度加载失败');
      });
    const visibility = () => controller.current?.setVisible(document.visibilityState === 'visible' && !exitDialog.current?.open);
    const leaving = () => {
      controller.current?.setVisible(false);
      controller.current?.checkpointTime();
    };
    const checkpoint = setInterval(() => controller.current?.checkpointTime(), 1000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leaving);
    window.addEventListener('pageshow', visibility);
    window.addEventListener('beforeunload', leaving);
    return () => {
      clearInterval(checkpoint);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leaving);
      window.removeEventListener('pageshow', visibility);
      window.removeEventListener('beforeunload', leaving);
      abort.abort();
      controller.current?.dispose();
      controller.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    if (session?.stage === 'spelling' && session.lastAnswer !== null) {
      root.current?.querySelector<HTMLInputElement>('input[aria-label="完整单词"]')?.focus();
    }
  }, [session?.stage, session?.lastAnswer, session?.revision, view?.busy]);

  useEffect(() => {
    if (!view?.session.grading || view.busy) return;
    const timer = setTimeout(() => setAttempt((value) => value + 1), 1500);
    return () => clearTimeout(timer);
  }, [view]);

  async function exit() {
    if (exiting) return;
    setExiting(true);
    try {
      await controller.current?.flushForExit();
      navigate('/page/learning-agent');
    } catch {
      exitDialog.current?.close();
    } finally {
      setExiting(false);
      controller.current?.setVisible(document.visibilityState === 'visible');
    }
  }
  const act = (payload: Parameters<LearningStudyController['act']>[0]) => {
    void controller.current?.act(payload);
  };
  const flush = () => {
    void controller.current?.flush().catch(() => undefined);
  };
  const disabled = Boolean(view?.busy || session?.grading || view?.conflict || view?.retryRequired);
  const feedback = session?.stage === 'feedback' && !view?.dirty;
  const showingSpellingHint = view?.spellingFeedback?.hinted ?? session?.spellingHint;
  const spellingReady =
    Boolean(view?.spelling.trim()) &&
    (!session?.spellingHint ||
      [...session.spellingMask].every((letter, index) => letter !== '_' || Boolean(view?.spelling[index] && view.spelling[index] !== '_')));
  const translationKey = `${session?.id}:${session?.currentIndex}`;
  const missingTranslations =
    exercises.flatMap((item, index) => (view?.translations[item.collocationId]?.trim() ? [] : [index]));
  const showTranslationValidation = translationValidation === translationKey && missingTranslations.length > 0;
  const progressRatio = session?.topicIds.length ? session.currentIndex / session.topicIds.length : 0;
  const progressTone = progressRatio >= 1 ? 'complete' : progressRatio >= 2 / 3 ? 'advanced' : progressRatio >= 1 / 3 ? 'middle' : 'early';
  const meaningGroups = new Map<string, { partOfSpeech: string; meanings: string[] }>();
  for (const meaning of word?.aiContent.commonMeanings ?? []) {
    const partOfSpeech = meaning.partOfSpeech.trim();
    const key = partOfSpeech.toLowerCase().replace(/\.$/, '');
    const group = meaningGroups.get(key) ?? { partOfSpeech, meanings: [] };
    const chinese = meaning.chinese.trim();
    if (chinese && !group.meanings.includes(chinese)) group.meanings.push(chinese);
    meaningGroups.set(key, group);
  }

  return (
    <main ref={root} className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>英语学习 Agent</span>
          <h1>{isReview ? '单词复习' : '新词学习'}</h1>
        </div>
        <button
          type="button"
          className={styles.exitButton}
          aria-label="退出"
          title="退出"
          aria-haspopup="dialog"
          onClick={() => {
            controller.current?.setVisible(false);
            exitDialog.current?.showModal();
          }}
        >
          <FontAwesomeIcon icon={faArrowRightFromBracket} aria-hidden="true" />
        </button>
      </header>
      <dialog
        ref={exitDialog}
        className={styles.exitDialog}
        aria-labelledby="study-exit-title"
        onClose={() => {
          if (!exiting) controller.current?.setVisible(document.visibilityState === 'visible');
        }}
        onCancel={(event) => {
          if (exiting) event.preventDefault();
        }}
      >
        <h2 id="study-exit-title">保存当前进度并退出么？</h2>
        <div className={styles.exitDialogActions}>
          <button type="button" className={styles.secondary} disabled={exiting} onClick={() => exitDialog.current?.close()}>
            取消
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={exiting}
            onClick={() => {
              void exit();
            }}
          >
            {exiting ? '保存中…' : '确认退出'}
          </button>
        </div>
      </dialog>
      {loadError && (
        <div className={styles.notice} role="alert">
          <p>{loadError}</p>
          <button onClick={() => setAttempt((value) => value + 1)}>重新加载</button>
        </div>
      )}
      {empty && (
        <section className={styles.card}>
          <h2>还没有学习批次</h2>
          <p>返回 Agent 首页，准备要学习或复习的单词。</p>
          <button onClick={() => navigate('/page/learning-agent')}>返回首页</button>
        </section>
      )}
      {!view && !loadError && !empty && <p role="status">正在恢复学习进度…</p>}
      {view && session && (
        <>
          <div className={styles.progress}>
            <div className={styles.progressSummary}>
              <span>
                词书 #{session.bookId} · 已完成 {session.currentIndex} / {session.topicIds.length} 词
              </span>
              <progress
                data-tone={progressTone}
                value={session.currentIndex}
                max={Math.max(1, session.topicIds.length)}
                aria-label="本批学习进度"
              />
            </div>
            <span role="status">{view.saving ? '保存中…' : view.dirty ? '草稿待保存' : '进度已保存'}</span>
          </div>
          {view.error && (
            <div className={styles.notice} role="alert">
              <p>{view.error}</p>
              <div className={styles.actions}>
                {!view.conflict && (
                  <button
                    onClick={() => {
                      void controller.current?.retry();
                    }}
                  >
                    重试保存或提交
                  </button>
                )}
                <button onClick={() => setAttempt((value) => value + 1)}>重新加载进度</button>
              </div>
            </div>
          )}
          {waitingForWord ? (
            <section className={`${styles.card} ${styles.resourceLoading}`} aria-busy={wordResource?.status !== 'error'}>
              <span className={styles.badge}>第 {session.currentIndex + 1} 词</span>
              {wordResource?.status === 'error' ? (
                <>
                  <h2>学习资源加载失败</h2>
                  <p role="alert">{wordResource.error || '当前词的学习资源暂时无法加载，请重试。'}</p>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={view.busy}
                    onClick={() => {
                      void controller.current?.retryWord();
                    }}
                  >
                    重试加载
                  </button>
                </>
              ) : (
                <div role="status">
                  <span className={styles.loadingSpinner} aria-hidden="true" />
                  <h2>正在加载学习资源…</h2>
                  <p className={styles.muted}>正在准备单词资料和 AI 学习内容，请稍候。</p>
                </div>
              )}
            </section>
          ) : session.status === 'completed' ? (
            <Navigate to={`/page/learning-agent/summaries/${session.id}`} replace />
          ) : (
            word && (
              <section className={styles.card} aria-busy={disabled}>
                <div className={styles.stepHeading}>
                  <span className={styles.badge}>第 {session.currentIndex + 1} 词</span>
                  <span className={styles.stageLabel}>
                    {['cloze', 'cloze_feedback'].includes(session.stage) ? (
                      <span className={styles.translationHelp}>
                        <button type="button" className={styles.stageHelpButton} aria-describedby="cloze-help">
                          {stageLabels[session.stage]}
                        </button>
                        <span id="cloze-help" role="tooltip" className={styles.helpTooltip}>
                          根据中文句意补全英文，每个空填写对应的单词。
                        </span>
                      </span>
                    ) : stageLabels[session.stage]}
                    {['translation', 'feedback', 'listening'].includes(session.stage) && (
                      <span className={styles.translationHelp}>
                        <button
                          type="button"
                          aria-label={session.stage === 'listening' ? '听写说明' : '翻译说明'}
                          aria-describedby="translation-help"
                          className={styles.helpButton}
                        >
                          <FontAwesomeIcon icon={faCircleQuestion} aria-hidden="true" />
                        </button>
                        <span id="translation-help" role="tooltip" className={styles.helpTooltip}>
                          {session.stage === 'listening' ? '听例句，选择空缺的单词' : '使用刚才学习的含义和固定搭配翻译成英文句子'}
                        </span>
                      </span>
                    )}
                  </span>
                </div>
                {session.stage === 'basic' && (
                  <div className={styles.basicContent}>
                    <h2 className={styles.word} lang="en">
                      {word.details.word}
                    </h2>
                    <div className={styles.pronunciations}>
                      {(['Uk', 'Us'] as const).map((accent) => (
                        <div key={accent}>
                          <span>
                            {accent === 'Uk' ? '英' : '美'} {word.details[`accent${accent}`] || '暂无音标'}
                          </span>
                          {word.details[`audio${accent}`] ? (
                            <SpeakerButton
                              label={`${accent === 'Uk' ? '英式' : '美式'}发音`}
                              onPlay={() => lessonAudio.play(word.details[`audio${accent}`])}
                            />
                          ) : (
                            <small>暂无发音</small>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className={styles.meanings}>
                      {[...meaningGroups.entries()].map(([key, group]) => (
                        <p key={key}>
                          {group.partOfSpeech} {group.meanings.join('；')}
                        </p>
                      ))}
                    </div>
                    {firstSentence ? (
                      <article className={styles.basicExample} aria-label="百词斩第一个例句">
                        {firstSentence.image ? (
                          <img
                            src={firstSentence.image}
                            alt="例句配图"
                            onError={(event) => {
                              event.currentTarget.hidden = true;
                            }}
                          />
                        ) : (
                          <small>暂无例句图片</small>
                        )}
                        <p className={styles.sentence}>
                          <span lang="en">{firstSentence.english}</span>
                          {firstSentence.audio ? (
                            <SpeakerButton label="例句发音" onPlay={() => lessonAudio.play(firstSentence.audio)} />
                          ) : (
                            <small>暂无例句音频</small>
                          )}
                        </p>
                        <p className={styles.muted}>{firstSentence.chinese}</p>
                      </article>
                    ) : (
                      <p className={styles.muted}>暂无百词斩例句</p>
                    )}
                    {lessonAudio.message && (
                      <p role="status" className={styles.muted}>
                        {lessonAudio.message}
                      </p>
                    )}
                    <button
                      type="button"
                      className={styles.primary}
                      aria-label="学习常见搭配"
                      title="学习常见搭配"
                      disabled={disabled}
                      onClick={() => act({ type: 'next' })}
                    >
                      <FontAwesomeIcon icon={faArrowRight} aria-hidden="true" />
                    </button>
                  </div>
                )}
                {!isReview && session.stage === 'collocations' && (
                  <div className={styles.collocationLesson}>
                    <div className={styles.collocationHeading}>
                      <h2 className={styles.collocationWord} lang="en">
                        {word.details.word}
                      </h2>
                      <span className={styles.muted}>共 {word.aiContent.collocations.length} 个搭配</span>
                    </div>
                    <ol className={styles.collocationList} aria-label={`${word.details.word} 的常见搭配`} role="list">
                      {word.aiContent.collocations.map((collocation, index) => (
                        <li key={collocation.collocationId} className={styles.collocationItem}>
                          <span className={styles.collocationNumber} aria-hidden="true">{index + 1}</span>
                          <div className={styles.collocationBody}>
                            <h3 className={styles.collocationPhrase} lang="en">{collocation.phrase}</h3>
                            <p className={styles.collocationExplanation}>{collocation.chinese}</p>
                            <article className={styles.collocationExample} aria-label={`搭配 ${index + 1} 的例句`}>
                              <p lang="en">{collocation.exampleEn}</p>
                              <p className={styles.muted}>{collocation.exampleCn}</p>
                            </article>
                          </div>
                        </li>
                      ))}
                    </ol>
                    <div className={styles.collocationActions}>
                      <button type="button" className={styles.primary} disabled={disabled} onClick={() => act({ type: 'next' })}>
                        开始拼写
                      </button>
                    </div>
                  </div>
                )}
                {session.stage === 'spelling' && (
                  <div className={styles.spellingArea} data-spelling-error={view.spellingFeedback ? true : undefined}>
                    <div className={styles.spellingPronunciation}>
                      <span className={styles.phonetic}>
                        {(preference === 'uk'
                          ? word.details.accentUk || word.details.accentUs
                          : word.details.accentUs || word.details.accentUk) || '暂无音标'}
                      </span>
                      {exerciseAudio && <SpeakerButton label="播放单词发音" onPlay={audio.play} />}
                    </div>
                    {!exerciseAudio && <p className={styles.muted}>缺少单词音频，可跳过拼写环节。</p>}
                    {audio.message && (
                      <p role="status" className={styles.muted}>
                        {audio.message}
                      </p>
                    )}
                    {exerciseAudio && (
                      <form
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            if (!event.repeat && !disabled && spellingReady) act({ type: 'spell', answer: view.spelling });
                          }
                        }}
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (!disabled && spellingReady) act({ type: 'spell', answer: view.spelling });
                        }}
                      >
                        <div className={styles.spellingEntry}>
                          {showingSpellingHint ? (
                            <div className={styles.gapLetters} role="group" aria-label="补全拼写提示">
                              {[...session.spellingMask].map((letter, index) =>
                                letter === '_' ? (
                                  <input
                                    key={index}
                                    className={styles.gapLetter}
                                    data-spelling-gap={index}
                                    aria-label={`第 ${index + 1} 个字母`}
                                    lang="en"
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    autoFocus={index === session.spellingMask.indexOf('_')}
                                    maxLength={1}
                                    disabled={disabled}
                                    value={view.spelling[index] && view.spelling[index] !== '_' ? view.spelling[index] : ''}
                                    onChange={(event) => {
                                      const value = event.target.value.replace(/[^a-z]/gi, '').slice(-1);
                                      const letters = [...session.spellingMask].map((item, position) =>
                                        item === '_' ? view.spelling[position] || '_' : item
                                      );
                                      letters[index] = value || '_';
                                      controller.current?.edit({ spelling: letters.join('') });
                                      if (value) {
                                        const next = [
                                          ...(root.current?.querySelectorAll<HTMLInputElement>('input[data-spelling-gap]') ?? []),
                                        ].find((input) => Number(input.dataset.spellingGap) > index);
                                        next?.focus();
                                      }
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Backspace' && !event.currentTarget.value) {
                                        event.preventDefault();
                                        const previous = [
                                          ...(root.current?.querySelectorAll<HTMLInputElement>('input[data-spelling-gap]') ?? []),
                                        ]
                                          .filter((input) => Number(input.dataset.spellingGap) < index)
                                          .at(-1);
                                        previous?.focus();
                                      }
                                    }}
                                    onBlur={flush}
                                  />
                                ) : (
                                  <span key={index} className={styles.givenLetter}>
                                    {letter}
                                  </span>
                                )
                              )}
                            </div>
                          ) : (
                            <input
                              className={styles.spellingInput}
                              lang="en"
                              aria-label="完整单词"
                              placeholder="拼写单词，回车确认"
                              autoComplete="off"
                              autoCorrect="off"
                              autoCapitalize="none"
                              spellCheck={false}
                              autoFocus
                              value={view.spelling}
                              maxLength={200}
                              disabled={disabled}
                              onChange={(event) => controller.current?.edit({ spelling: event.target.value })}
                              onBlur={flush}
                            />
                          )}
                          {!showingSpellingHint && (
                            <button
                              type="button"
                              className={styles.spellingHintAction}
                              aria-label="提示"
                              title="提示"
                              disabled={disabled}
                              onClick={() => act({ type: 'hint' })}
                            >
                              <FontAwesomeIcon icon={faLightbulb} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        {view.spellingFeedback && (
                          <p className={styles.wrong} role="status">
                            正确拼写：<span lang="en">{word.details.word}</span>
                          </p>
                        )}
                        {!view.dirty && session.lastAnswer === 'correct' && (
                          <p className={styles.muted} role="status">
                            提示练习完成，请不看提示再拼写一次。
                          </p>
                        )}
                      </form>
                    )}
                    {(!exerciseAudio || audio.failed) && (
                      <button
                        className={styles.secondary}
                        disabled={disabled}
                        onClick={() => act({ type: 'skip', reason: exerciseAudio ? 'playback_error' : 'missing_resource' })}
                      >
                        跳过拼写
                      </button>
                    )}
                  </div>
                )}
                {word.reviewContent && ['cloze', 'cloze_feedback'].includes(session.stage) && (
                  <ReviewCloze
                    key={`${session.id}:${word.topicId}`}
                    exercises={word.reviewContent.clozeExercises}
                    collocations={word.aiContent.collocations}
                    answers={view.clozeAnswers}
                    grades={session.clozeGrades ?? []}
                    submitted={session.stage === 'cloze_feedback'}
                    busy={disabled}
                    isLastWord={session.currentIndex + 1 === session.topicIds.length}
                    onChange={(clozeAnswers) => controller.current?.edit({ clozeAnswers })}
                    onSubmit={() => { void controller.current?.grade('cloze'); }}
                    onNext={() => act({ type: 'next' })}
                    onBlur={flush}
                  />
                )}
                {!isReview && ['translation', 'feedback'].includes(session.stage) && (
                  <form
                    className={styles.translationForm}
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (disabled) return;
                      if (missingTranslations.length) {
                        setTranslationValidation(translationKey);
                        root.current
                          ?.querySelector<HTMLTextAreaElement>(`textarea[data-translation-index="${missingTranslations[0]}"]`)
                          ?.focus();
                        return;
                      }
                      setTranslationValidation(null);
                      void controller.current?.grade();
                    }}
                  >
                    {exercises.map((exercise, index) => {
                      const grade = feedback ? session.grades.find((item) => item.collocationId === exercise.collocationId) : undefined;
                      const presentation = grade ? translationGradePresentation[grade.grade] : undefined;
                      const collapseReview = grade?.grade === 'perfect' || grade?.grade === 'acceptable';
                      const missing = showTranslationValidation && missingTranslations.includes(index);
                      const hintShown = session.translationHints.includes(exercise.collocationId);
                      const reviewContent = grade && (
                        <TranslationFeedback
                          answer={session.translations[exercise.collocationId] ?? ''}
                          grade={grade}
                          referenceEn={exercise.referenceEn}
                        />
                      );
                      return (
                        <article className={styles.translationExercise} key={exercise.collocationId}>
                          <div className={styles.translationPrompt}>
                            <label htmlFor={`translation-answer-${index}`}>
                              {index + 1}. {exercise.chinese}
                            </label>
                            <button
                              type="button"
                              className={styles.translationHintButton}
                              title="提示"
                              aria-label={`第 ${index + 1} 题提示`}
                              aria-expanded={hintShown}
                              aria-controls={hintShown ? `translation-hint-${index}` : undefined}
                              disabled={disabled}
                              onClick={() => act({ type: 'hint', collocationId: exercise.collocationId })}
                            >
                              <FontAwesomeIcon icon={faLightbulb} aria-hidden="true" />
                            </button>
                          </div>
                          {hintShown && (
                            <TranslationHint
                              id={`translation-hint-${index}`}
                              collocationId={exercise.collocationId}
                              collocations={word.aiContent.collocations}
                            />
                          )}
                          <div className={styles.translationAnswerRow} data-graded={grade ? true : undefined}>
                            <div
                              className={styles.translationAnswer}
                              data-invalid={missing || undefined}
                              data-result={presentation?.tone}
                            >
                              <span className={styles.answerMeasure} aria-hidden="true">
                                {(view.translations[exercise.collocationId] ?? '') + ' '}
                              </span>
                              <textarea
                                id={`translation-answer-${index}`}
                                data-translation-index={index}
                                aria-label={`第 ${index + 1} 题英文翻译`}
                                placeholder="请翻译成英文"
                                aria-invalid={missing || undefined}
                                aria-describedby={
                                  [hintShown ? `translation-hint-${index}` : '', missing ? `translation-error-${index}` : '']
                                    .filter(Boolean)
                                    .join(' ') || undefined
                                }
                                lang="en"
                                rows={1}
                                spellCheck={false}
                                maxLength={2000}
                                disabled={disabled}
                                value={view.translations[exercise.collocationId] ?? ''}
                                onChange={(event) =>
                                  controller.current?.edit({
                                    translations: { ...view.translations, [exercise.collocationId]: event.target.value },
                                  })
                                }
                                onBlur={flush}
                              />
                            </div>
                            {grade && presentation && (
                              <span
                                className={styles.translationResultIcon}
                                data-result={presentation.tone}
                                role="img"
                                aria-label={gradeLabels[grade.grade]}
                              >
                                <FontAwesomeIcon icon={presentation.icon} aria-hidden="true" />
                              </span>
                            )}
                          </div>
                          {missing && (
                            <p id={`translation-error-${index}`} className={styles.translationFieldError}>
                              请补充这句的英文翻译
                            </p>
                          )}
                          {grade && (collapseReview ? (
                            <details className={styles.translationReview}>
                              <summary className={styles.translationReviewToggle}>
                                <span className={styles.translationReviewExpand}>
                                  查看批注
                                  <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" />
                                </span>
                                <span className={styles.translationReviewCollapse}>
                                  收起批注
                                  <FontAwesomeIcon icon={faChevronUp} aria-hidden="true" />
                                </span>
                              </summary>
                              <span className={styles.translationGradeLabel} data-result={presentation?.tone}>
                                {gradeLabels[grade.grade]}
                              </span>
                              {reviewContent}
                            </details>
                          ) : (
                            <div className={styles.translationReview}>
                              <span className={styles.translationGradeLabel} data-result={presentation?.tone}>
                                {gradeLabels[grade.grade]}
                              </span>
                              {reviewContent}
                            </div>
                          ))}
                        </article>
                      );
                    })}
                    {showTranslationValidation && (
                      <div className={styles.translationValidation} role="status">
                        <FontAwesomeIcon icon={faCircleExclamation} aria-hidden="true" />
                        <span>还有 {missingTranslations.length} 句未完成，补充后就可以提交。</span>
                      </div>
                    )}
                    <div className={styles.translationActions}>
                      <button type="submit" className={styles.primary} disabled={disabled}>
                        {session.grading ? '批改中…' : feedback ? '重新提交' : '提交'}{' '}
                        <FontAwesomeIcon icon={faClipboardCheck} aria-hidden="true" />
                      </button>
                      {feedback && (
                        <button type="button" className={styles.secondary} disabled={disabled} onClick={() => act({ type: 'next' })}>
                          {isReview ? '查看完毕，完成本词复习' : '查看完毕，开始听写'}
                        </button>
                      )}
                    </div>
                  </form>
                )}
                {!isReview && session.stage === 'listening' && (
                  <div className={styles.listeningArea}>
                    {session.listening ? (
                      <>
                        <p className={styles.listeningSentence}>
                          <span lang="en">{session.listening.sentence}</span>
                          <SpeakerButton label="播放例句音频" onPlay={audio.play} />
                        </p>
                        {audio.message && (
                          <p className={styles.muted} role="status">
                            {audio.message}
                          </p>
                        )}
                        <div className={styles.listeningOptions}>
                          {session.listening.options.map((option) => {
                            const wrong = view.listeningFeedback?.topicId === option.topicId;
                            const meaning = view.listeningFeedback?.chinese || '暂无释义';
                            return (
                              <button
                                key={option.topicId}
                                type="button"
                                disabled={disabled}
                                data-wrong={wrong || undefined}
                                onClick={() => act({ type: 'listen', topicId: option.topicId })}
                              >
                                <span lang="en">{option.word}</span>
                                {wrong && (
                                  <small lang="zh" title={meaning}>
                                    {meaning}
                                  </small>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <p className={styles.muted}>缺少可用的例句音频、含目标词的例句或干扰选项，可跳过本环节。</p>
                    )}
                    {(!session.listening || audio.failed) && (
                      <button
                        className={styles.secondary}
                        disabled={disabled}
                        onClick={() => act({ type: 'skip', reason: session.listening ? 'playback_error' : 'missing_resource' })}
                      >
                        跳过听写并完成本词
                      </button>
                    )}
                  </div>
                )}
              </section>
            )
          )}
        </>
      )}
    </main>
  );
}
