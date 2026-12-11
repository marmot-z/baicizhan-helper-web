import { ApiError } from './api';
import { accountSession } from './accountSession';
import { isRecord } from './learningPreparation';

export interface ProgressImportBook {
  bookId: number;
  bookRevision: number;
}

export interface ProgressImportResult {
  importedCount: number;
  existingCount: number;
  killedCount: number;
  skippedCount: number;
}

export interface ProgressImportJob extends ProgressImportBook {
  status: 'idle' | 'syncing' | 'completed' | 'failed';
  result: ProgressImportResult | null;
  error: string | null;
}

export function isProgressImportJob(value: unknown): value is ProgressImportJob {
  if (!isRecord(value) || !Number.isSafeInteger(value.bookId) || Number(value.bookId) <= 0 ||
    !Number.isSafeInteger(value.bookRevision) || Number(value.bookRevision) < 0 || typeof value.status !== 'string' ||
    !['idle', 'syncing', 'completed', 'failed'].includes(value.status)) return false;

  if (value.status === 'completed') {
    if (!isRecord(value.result) || value.error !== null) return false;
    const result = value.result;
    return ['importedCount', 'existingCount', 'killedCount', 'skippedCount'].every((field) =>
      Number.isSafeInteger(result[field]) && Number(result[field]) >= 0) &&
      Number(result.killedCount) <= Number(result.importedCount) + Number(result.existingCount);
  }

  return value.result === null && (value.status === 'failed'
    ? typeof value.error === 'string' && value.error.trim().length > 0 : value.error === null);
}

export interface ProgressImportState {
  job: ProgressImportJob | null;
  checking: boolean;
  busy: boolean;
  error: string;
  coolingDown: boolean;
  feedback: { status: 'checking' | 'syncing' | 'completed' | 'failed'; error: string } | null;
}

interface ProgressImportApi {
  getProgressImport(book: ProgressImportBook, signal: AbortSignal): Promise<ProgressImportJob>;
  startProgressImport(book: ProgressImportBook, signal: AbortSignal): Promise<ProgressImportJob>;
}

export function isProgressImportBusy(state: ProgressImportState): boolean {
  return state.checking || state.busy || state.job?.status === 'syncing';
}

export function createProgressImportMonitor(
  book: ProgressImportBook,
  api: ProgressImportApi,
  onCompleted: (signal: AbortSignal) => Promise<void>,
) {
  const accountVersion = accountSession.getVersion();
  let state: ProgressImportState = { job: null, checking: true, busy: false, error: '', coolingDown: false, feedback: null };
  let running = false;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
  let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
  let nextManualAt = 0;
  let reporting = false;
  let feedbackKey = '';
  let completedHandled = false;
  let needsCheck = false;
  let permissionBlocked = false;
  const listeners = new Set<() => void>();
  const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

  function isCurrent(request?: AbortController): boolean {
    if (!running || request?.signal.aborted || accountSession.isSwitching()) return false;
    try {
      accountSession.assertCurrent(accountVersion);
      return true;
    } catch {
      return false;
    }
  }

  function publish(patch: Partial<ProgressImportState>) {
    if (!isCurrent()) return;
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  function presentFeedback(feedback: NonNullable<ProgressImportState['feedback']>, terminal = false) {
    const key = `${feedback.status}:${feedback.error}`;
    // Background refreshes must not extend the same result's lifetime or revive an expired message.
    if (key === feedbackKey) return;
    feedbackKey = key;
    clearTimeout(feedbackTimer);
    publish({ feedback });
    if (terminal) {
      feedbackTimer = setTimeout(() => { publish({ feedback: null }); }, 10_000);
    }
  }

  function schedule() {
    if (isCurrent() && online() && !permissionBlocked && (state.job?.status === 'syncing' || needsCheck)) {
      timer = setTimeout(() => { void requestJob(); }, 2000);
    }
  }

  async function requestJob(start = false, manual = false) {
    if (!isCurrent() || controller || (!start && !manual && permissionBlocked) || (start && state.job?.status === 'syncing')) return;
    clearTimeout(timer);
    if (!online()) {
      publish({ checking: false, error: '当前离线，请联网后重试同步。' });
      if (reporting) presentFeedback({ status: 'failed', error: '当前离线，请联网后重试同步。' }, true);
      return;
    }

    const request = new AbortController();
    controller = request;
    permissionBlocked = false;
    if (start) {
      needsCheck = true;
      completedHandled = false;
    }
    publish({ busy: true, error: '', ...(start ? { job: null } : {}) });
    try {
      const job = await (start ? api.startProgressImport(book, request.signal) : api.getProgressImport(book, request.signal));
      if (!isCurrent(request)) return;
      if (!isProgressImportJob(job) || job.bookId !== book.bookId || job.bookRevision !== book.bookRevision) {
        throw new Error('百词斩进度同步状态格式异常，请重试');
      }
      needsCheck = false;
      publish({ job });
      if (job.status === 'syncing') {
        reporting = true;
        presentFeedback({ status: 'syncing', error: '' });
      }
      if (job.status === 'completed' && !completedHandled) {
        try {
          await onCompleted(request.signal);
          if (!isCurrent(request)) return;
          completedHandled = true;
        } catch (error) {
          if (!isCurrent(request)) return;
          if (error instanceof ApiError && (error.code === 401 || error.code === 403)) throw error;
          throw new Error('百词斩进度已同步，学习档案刷新失败，请刷新页面。');
        }
      }
      if (reporting && (job.status === 'completed' || job.status === 'failed')) {
        presentFeedback({ status: job.status, error: job.error ?? '' }, true);
        reporting = false;
      } else if (reporting && job.status === 'idle') {
        presentFeedback({ status: 'failed', error: '暂无正在执行的同步任务，请重新同步。' }, true);
        reporting = false;
      }
    } catch (error) {
      if (!isCurrent(request)) return;
      permissionBlocked = error instanceof ApiError && (error.code === 401 || error.code === 403);
      const message = error instanceof Error ? error.message : '百词斩进度同步暂时失败，请重试。';
      publish({ error: message });
      if (reporting) {
        const imported = state.job?.status === 'completed' && message.startsWith('百词斩进度已同步，');
        presentFeedback({ status: imported ? 'completed' : 'failed', error: message }, true);
        if (imported) reporting = false;
      }
    } finally {
      if (controller === request) controller = null;
      if (isCurrent(request)) {
        publish({ checking: false, busy: false });
        schedule();
      }
    }
  }

  async function manualRequest(start: boolean) {
    if (!isCurrent() || controller || Date.now() < nextManualAt) return;
    nextManualAt = Date.now() + 2000;
    reporting = true;
    feedbackKey = '';
    clearTimeout(cooldownTimer);
    publish({ coolingDown: true });
    cooldownTimer = setTimeout(() => { publish({ coolingDown: false }); }, 2000);
    presentFeedback({ status: start ? 'syncing' : 'checking', error: '' });
    await requestJob(start, true);
  }

  const recover = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void requestJob();
  };
  const offline = () => { clearTimeout(timer); };

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    synchronize: () => manualRequest(state.job?.status !== 'syncing'),
    refresh: () => manualRequest(false),
    start() {
      running = true;
      window.addEventListener('online', recover);
      window.addEventListener('offline', offline);
      window.addEventListener('focus', recover);
      document.addEventListener('visibilitychange', recover);
      void requestJob();

      return () => {
        running = false;
        controller?.abort();
        controller = null;
        clearTimeout(timer);
        clearTimeout(feedbackTimer);
        clearTimeout(cooldownTimer);
        window.removeEventListener('online', recover);
        window.removeEventListener('offline', offline);
        window.removeEventListener('focus', recover);
        document.removeEventListener('visibilitychange', recover);
      };
    },
  };
}
