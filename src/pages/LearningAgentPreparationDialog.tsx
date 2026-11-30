import { useEffect, useRef, useState } from 'react';
import { learningAgentService } from '../services/learningAgentService';
import type { LearningAgentProfile } from '../services/learningAgentService';
import type { LearningPreparationResult, LearningPreparationUpdate } from '../services/learningPreparation';
import shared from './LearningAgent.module.css';
import styles from './LearningAgentPreparationDialog.module.css';

const stages = { loading_details: '正在加载单词资料…', generating: '正在生成学习内容…', saving: '即将准备就绪…' };

interface View {
  topicIds: number[] | null;
  progress: Extract<LearningPreparationUpdate, { type: 'progress' }> | null;
  result: LearningPreparationResult | null;
  error: string;
  busy: boolean;
}

const initialView: View = { topicIds: null, progress: null, result: null, error: '', busy: true };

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
    return () => element?.close();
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
          if (event.type === 'selected') setView((previous) => ({ ...previous, topicIds: event.topicIds }));
          else if (event.type === 'progress') setView((previous) => ({ ...previous, progress: event }));
          else if (event.type === 'word_error') setView((previous) => ({ ...previous, error: event.message }));
        });
      })
      .then((result) => {
        if (!controller.signal.aborted) {
          setView((previous) => ({ ...previous, result, busy: false }));
          if (result.readyToStudy && result.sessionId) onReady();
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setView((previous) => ({ ...previous, busy: false, error: error instanceof Error ? error.message : '准备失败，请重试' }));
      });
    return () => controller.abort();
  }, [bookId, bookRevision, dailyNew, dailyReview, attempt, onReady]);

  const noWords = view.result?.topicIds.length === 0;
  const failed = !view.busy && !noWords && !view.result?.readyToStudy;
  const title = view.busy ? '正在准备学习' : noWords ? '暂无学习单词' : failed ? '准备失败' : '准备就绪';
  const bookName = profile.book?.name ?? `词书 #${bookId}`;
  let message = '学习内容已准备好，即将进入学习。';
  if (noWords) message = dailyNew === 0 ? '每日新学为 0，暂无新词需要准备。' : '当前学习路线已学完。';
  else if (failed) message = view.error || '学习内容暂时无法准备，请重试。';
  return (
    <dialog
      ref={dialog}
      className={`${shared.bookPicker} ${styles.dialog}`}
      aria-labelledby="agent-preparation-title"
      aria-describedby="agent-preparation-overview"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 className={styles.title} id="agent-preparation-title">
        {title}
      </h2>
      <p className={styles.overview} id="agent-preparation-overview">
        <span className={styles.bookName} title={bookName}>{bookName}</span>
        {Boolean(view.topicIds?.length) && <span className={styles.wordCount}>· 本次 {view.topicIds?.length} 词</span>}
      </p>
      {view.busy ? (
        <div className={styles.status} role="status">
          <span className={shared.routeSpinner} aria-hidden="true" />
          <span>{view.progress ? stages[view.progress.stage] : '正在选择单词…'}</span>
        </div>
      ) : (
        <p className={`${styles.message} ${failed ? styles.error : ''}`} role={failed ? 'alert' : 'status'}>
          {message}
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.cancel} onClick={onClose}>
          {view.busy ? '取消' : '关闭'}
        </button>
        {failed && (
          <button type="button" className={shared.primaryAction} onClick={() => setAttempt((value) => value + 1)}>
            重试
          </button>
        )}
      </div>
    </dialog>
  );
}
