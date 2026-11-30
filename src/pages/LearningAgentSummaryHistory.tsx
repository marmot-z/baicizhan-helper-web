import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { accountSession } from '../services/accountSession';
import { learningAgentService } from '../services/learningAgentService';
import type { LearningAgentProfile } from '../services/learningAgentService';
import { formatSummaryTime } from '../services/learningSummary';
import type { SummaryHistoryItem, SummaryTeachingStatus } from '../services/learningSummary';
import { useAuthStore } from '../stores/authStore';
import styles from './LearningAgentSummary.module.css';

const teachingLabels: Record<SummaryTeachingStatus, string> = {
  idle: '学习记录已保存', generating: '小教学整理中', ready: '小教学已整理', failed: '小教学待重试',
};

export default function LearningAgentSummaryHistory() {
  const accountVersion = useAuthStore(accountSession.getVersion);
  return <SummaryHistoryPage key={accountVersion} />;
}

function SummaryHistoryPage() {
  const [profile, setProfile] = useState<LearningAgentProfile | null>(null);
  const [items, setItems] = useState<SummaryHistoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const requestAbort = useRef<AbortController | null>(null);
  const morePending = useRef(false);

  useEffect(() => {
    const abort = new AbortController();
    requestAbort.current = abort;
    setLoading(true);
    setError('');
    setPageError('');
    setItems([]);
    setNextCursor(null);
    void Promise.resolve().then(async () => {
      if (abort.signal.aborted) return;
      try {
        const current = await learningAgentService.getProfile(abort.signal);
        if (abort.signal.aborted) return;
        setProfile(current);
        if (!current) return;
        const page = await learningAgentService.getStudySummaryHistory(current.bookId, null, abort.signal);
        if (!abort.signal.aborted) {
          setItems(page.items);
          setNextCursor(page.nextCursor);
        }
      } catch (failure) {
        if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : '历史小结加载失败，请重试');
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    });
    return () => abort.abort();
  }, [attempt]);

  async function loadMore() {
    const abort = requestAbort.current;
    if (!profile || !nextCursor || !abort || abort.signal.aborted || morePending.current) return;
    morePending.current = true;
    setLoadingMore(true);
    setPageError('');
    try {
      const page = await learningAgentService.getStudySummaryHistory(profile.bookId, nextCursor, abort.signal);
      if (abort.signal.aborted) return;
      setItems((previous) => [...new Map([...previous, ...page.items].map((item) => [item.sessionId, item])).values()]);
      setNextCursor(page.nextCursor);
    } catch (failure) {
      if (!abort.signal.aborted) setPageError(failure instanceof Error ? failure.message : '更多小结加载失败，请重试');
    } finally {
      morePending.current = false;
      if (!abort.signal.aborted) setLoadingMore(false);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><span className={styles.eyebrow}>英语学习 Agent</span><h1>历史学习小结</h1></div>
        <Link to="/page/learning-agent">返回 Agent 首页</Link>
      </header>
      {loading ? <p role="status">正在加载历史小结…</p> : error ? (
        <div className={styles.notice} role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => setAttempt((value) => value + 1)}>重新加载</button>
        </div>
      ) : (
        <section className={styles.card} aria-labelledby="summary-history-title">
          <div className={styles.sectionHeading}>
            <div>
              <h2 id="summary-history-title">{profile?.book?.name ?? (profile ? `词书 #${profile.bookId}` : '还未选择词书')}</h2>
              <p>按完成时间排列，每轮学习的小结都保存在这里。</p>
            </div>
          </div>
          {!items.length && <p className={styles.muted}>{profile ? '这本词书还没有已完成的学习批次。完成一轮新词学习后，就可以在这里回顾。' : '先返回 Agent 首页选择词书，开始一轮学习。'}</p>}
          <ul className={styles.historyList}>
            {items.map((item) => (
              <li key={item.sessionId}>
                <Link className={styles.historyLink} to={`/page/learning-agent/summaries/${encodeURIComponent(item.sessionId)}`}>
                  <div className={styles.historyHeading}>
                    <h2><time dateTime={item.completedAt}>{formatSummaryTime(item.completedAt)}</time></h2>
                    <span>查看小结 →</span>
                  </div>
                  <p>完成 {item.totalWords} 个新词 · {teachingLabels[item.teachingStatus]}</p>
                </Link>
              </li>
            ))}
          </ul>
          {pageError && <p role="alert">{pageError}</p>}
          {nextCursor && <div className={styles.loadMore}><button type="button" disabled={loadingMore} onClick={() => { void loadMore(); }}>{loadingMore ? '加载中…' : pageError ? '重试加载更多' : '加载更多'}</button></div>}
        </section>
      )}
    </main>
  );
}
