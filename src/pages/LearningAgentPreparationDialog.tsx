import { useEffect, useRef, useState } from 'react';
import { learningAgentService } from '../services/learningAgentService';
import type { LearningAgentProfile } from '../services/learningAgentService';
import type { LearningPreparationResult, LearningPreparationUpdate, PreparedLearningWord } from '../services/learningPreparation';
import shared from './LearningAgent.module.css';
import styles from './LearningAgentPreparationDialog.module.css';

const stages = { loading_details: '加载单词资料', generating: 'AI 正在生成学习内容', saving: '校验并保存学习内容' };

interface View {
  topicIds: number[];
  words: Record<number, PreparedLearningWord>;
  failures: Record<number, string>;
  progress: Extract<LearningPreparationUpdate, { type: 'progress' }> | null;
  result: LearningPreparationResult | null;
  error: string;
  busy: boolean;
}

const initialView: View = { topicIds: [], words: {}, failures: {}, progress: null, result: null, error: '', busy: true };

export default function LearningAgentPreparationDialog({
  profile,
  onClose,
  onReady,
}: {
  profile: LearningAgentProfile;
  onClose: () => void;
  onReady: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>(initialView);
  const { bookId, bookRevision, dailyNew, dailyReview } = profile;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.querySelectorAll('audio').forEach((audio) => audio.pause());
      element?.close();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // The cancelled StrictMode setup must not send another preparation request.
    void Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        setView(initialView);
        return learningAgentService.prepareWords({ bookId, bookRevision }, controller.signal, (event) => {
          if (controller.signal.aborted) return;
          setView((previous) => {
            if (event.type === 'selected') return { ...previous, topicIds: event.topicIds };
            if (event.type === 'progress') return { ...previous, progress: event };
            if (event.type === 'word_ready') return { ...previous, words: { ...previous.words, [event.word.topicId]: event.word } };
            return { ...previous, failures: { ...previous.failures, [event.topicId]: event.message } };
          });
        });
      })
      .then((result) => {
        if (!controller.signal.aborted) {
          setView((previous) => ({ ...previous, result, busy: false }));
          if (result.complete && result.sessionId) onReady();
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setView((previous) => ({ ...previous, busy: false, error: error instanceof Error ? error.message : '准备失败，请重试' }));
      });
    return () => controller.abort();
  }, [bookId, bookRevision, dailyNew, dailyReview, attempt, onReady]);

  const title = view.busy ? '准备学习单词' : view.result?.complete ? '学习单词已准备好' : '学习单词尚未完成';
  const counted = view.progress && view.progress.stage !== 'generating';
  return (
    <dialog
      ref={dialog}
      className={`${shared.bookPicker} ${styles.dialog}`}
      aria-labelledby="agent-preparation-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 className={shared.pickerTitle} id="agent-preparation-title">
        {title}
      </h2>
      <div className={styles.body}>
        <p className={styles.muted}>
          {profile.book?.name ?? `词书 #${bookId}`} · 每日新学 {dailyNew} 词
        </p>
        {view.busy && (
          <div className={shared.routeStatus} role="status">
            <div className={shared.routeStatusHeading}>
              <span className={shared.routeSpinner} aria-hidden="true" />
              {view.progress ? stages[view.progress.stage] : '正在选择未学单词'}
            </div>
            <progress
              aria-label="准备学习单词进度"
              value={counted ? view.progress?.completed : undefined}
              max={counted ? Math.max(1, view.progress?.total ?? 0) : 1}
            />
            {counted && (
              <p>
                {view.progress?.completed} / {view.progress?.total} 词
              </p>
            )}
          </div>
        )}
        {view.error && (
          <p className={shared.pickerError} role="alert">
            {view.error}
          </p>
        )}
        {view.result && (
          <p role="status">
            {!view.result.topicIds.length
              ? dailyNew === 0
                ? '每日新学为 0，未准备新词。'
                : '当前学习路线已学完。'
              : `已准备 ${view.result.succeeded} / ${view.result.topicIds.length} 词${view.result.failed ? `，${view.result.failed} 词需要重试` : '。'}`}
          </p>
        )}
        <div className={styles.words}>
          {view.topicIds.map((topicId, index) => {
            const word = view.words[topicId];
            return word ? (
              <div className={styles.word} key={topicId}>
                <p>
                  {index + 1}. <strong lang="en">{word.details.word}</strong> · 已准备
                </p>
              </div>
            ) : (
              <div className={styles.word} key={topicId}>
                <p className={styles.placeholder}>
                  {index + 1}. 单词 #{topicId} · {view.failures[topicId] ?? (view.busy ? '准备中…' : '尚未准备完成')}
                </p>
              </div>
            );
          })}
        </div>
      </div>
      <div className={shared.pickerActions}>
        <button type="button" className={shared.secondaryAction} onClick={onClose}>
          {view.busy ? '取消准备' : '关闭'}
        </button>
        {!view.busy && !view.result?.complete && (
          <button type="button" className={shared.primaryAction} onClick={() => setAttempt((value) => value + 1)}>
            重试未完成项
          </button>
        )}
      </div>
    </dialog>
  );
}
