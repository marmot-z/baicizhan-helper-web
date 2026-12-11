import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { learningAgentService } from '../services/learningAgentService';
import { createProgressImportMonitor, isProgressImportBusy } from '../services/learningAgentProgressImport';
import type { ProgressImportBook, ProgressImportState } from '../services/learningAgentProgressImport';

const emptyState: ProgressImportState = { job: null, checking: false, busy: false, error: '', coolingDown: false, feedback: null };
const emptySnapshot = () => emptyState;
const emptySubscribe = () => () => {};

export function useLearningAgentProgressImport(
  book: ProgressImportBook | null,
  onCompleted: (signal: AbortSignal) => Promise<void>,
) {
  const bookId = book?.bookId;
  const bookRevision = book?.bookRevision;
  const monitor = useMemo(() => bookId !== undefined && bookRevision !== undefined
    ? createProgressImportMonitor({ bookId, bookRevision }, learningAgentService, onCompleted) : null,
  [bookId, bookRevision, onCompleted]);
  const state = useSyncExternalStore(monitor?.subscribe ?? emptySubscribe, monitor?.getSnapshot ?? emptySnapshot, emptySnapshot);
  useEffect(() => monitor?.start(), [monitor]);

  return {
    state,
    locked: isProgressImportBusy(state),
    synchronize: () => { void monitor?.synchronize(); },
  };
}
