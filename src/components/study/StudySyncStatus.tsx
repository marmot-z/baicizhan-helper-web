import { useEffect, useMemo, useState } from 'react';
import { getStudySyncScopeKey, useStudyStore } from '../../stores/studyStore';
import { useAuthStore } from '../../stores/authStore';
import { studyRecordStore } from '../../services/study/recordStore';
import { getStudySyncStatusView } from './studySyncStatusModel';
import './StudySyncStatus.css';

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

function BookSyncStatus({ bookId, scopeKey }: { bookId: number; scopeKey: string }) {
  const syncing = useStudyStore(state => state.syncingBookId === bookId);
  const result = useStudyStore(state => state.syncResults[bookId]);
  const failure = useStudyStore(state => state.syncFailures[scopeKey]);
  const retryAfter = useStudyStore(state => state.manualSyncRetryAfter[scopeKey] ?? 0);
  const [recordRevision, invalidateRecords] = useState(() => ({ bookId }));
  const [initializationFailed, setInitializationFailed] = useState(false);
  const [online, setOnline] = useState(isOnline);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let active = true;
    const current = () => active && getStudySyncScopeKey(bookId) === scopeKey;
    const refresh = () => {
      if (!current()) return;
      setInitializationFailed(false);
      invalidateRecords({ bookId });
    };
    const unsubscribe = studyRecordStore.subscribe(refresh);
    void studyRecordStore.initialize().then(refresh).catch(() => {
      if (current()) setInitializationFailed(true);
    });
    return () => { active = false; unsubscribe(); };
  }, [bookId, scopeKey]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (retryAfter <= Date.now()) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= retryAfter) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAfter]);

  const records = useMemo(() => {
    // Database notifications replace this revision; countdown ticks reuse the cached scalars.
    const book = studyRecordStore.getSnapshot().books[recordRevision.bookId];
    const pendingCount = (book?.pendingDoneQueue.length ?? 0) + (book?.inflightBatch?.records.length ?? 0);
    const hasSavedProgress = Object.keys(book?.totalRecords ?? {}).length > 0 || pendingCount > 0;
    return {
      pendingCount,
      hasSavedProgress,
      prepared: (book?.syncMeta.lastPulledAt ?? 0) > 0 || hasSavedProgress,
      needsFullPull: book?.syncMeta.needsFullPull ?? true,
    };
  }, [recordRevision]);
  const view = getStudySyncStatusView({
    syncing,
    ...records,
    result,
    failure,
    initializationFailed,
    online,
    retryAfter,
    now,
  });
  if (!view) return null;

  const retry = () => {
    if (view.retryDisabled || !isOnline() || getStudySyncScopeKey(bookId) !== scopeKey) return;
    setNow(Date.now());
    // The store owns errors, in-flight deduplication and the manual retry cooldown.
    void useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true }).catch(() => {});
  };
  return <aside className={`study-sync-status${view.showRetry ? ' study-sync-status--warning' : ''}`} aria-label="学习记录同步">
    <div className="study-sync-status__icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {view.showRetry ? <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5v5M12 16h.01" />
        </> : <>
          <path d="M7 17.5H6a4 4 0 0 1-.7-7.94 6.5 6.5 0 0 1 12.45-1.31A4.75 4.75 0 0 1 18 17.5h-1" />
          <path d="M12 20v-8m-3 3 3-3 3 3" />
        </>}
      </svg>
    </div>
    <div className="study-sync-status__content">
      <div className="study-sync-status__title">学习记录同步</div>
      <span className="study-sync-status__message" role="status" aria-live="polite">{view.label}</span>
      {view.detail && <p className="study-sync-status__detail">{view.detail}</p>}
      {view.showRetry && <button type="button" disabled={view.retryDisabled} onClick={retry}>
        {view.retryLabel}
      </button>}
    </div>
  </aside>;
}

export default function StudySyncStatus() {
  // A new account may select the same book; its local initialization state must reset too.
  useAuthStore(state => state.accountStorageId);
  useAuthStore(state => state.token);
  const bookId = useStudyStore(state => state.studyPlan?.book_id);
  if (!bookId) return null;
  const scopeKey = getStudySyncScopeKey(bookId);
  return <BookSyncStatus key={scopeKey} bookId={bookId} scopeKey={scopeKey} />;
}
