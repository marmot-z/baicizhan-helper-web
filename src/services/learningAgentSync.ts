import { ApiError } from './api';
import { accountSession } from './accountSession';
import { isRecord } from './learningPreparation';

export interface AgentStudySync {
  sessionId: string;
  status: 'not_applicable' | 'pending' | 'syncing' | 'synced' | 'failed' | 'uncertain';
  totalWords: number;
  autoSyncRequested: boolean;
  lastAttemptAt: string | null;
  syncedAt: string | null;
  error: string | null;
  errorCode: number | null;
  retryable: boolean;
}

function isNullableTime(value: unknown): boolean {
  return value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
}

export function isAgentStudySync(value: unknown): value is AgentStudySync {
  return isRecord(value) && typeof value.sessionId === 'string' && value.sessionId.length > 0 &&
    typeof value.status === 'string' && ['not_applicable', 'pending', 'syncing', 'synced', 'failed', 'uncertain'].includes(value.status) &&
    Number.isSafeInteger(value.totalWords) && Number(value.totalWords) >= 0 &&
    typeof value.autoSyncRequested === 'boolean' &&
    isNullableTime(value.lastAttemptAt) && isNullableTime(value.syncedAt) &&
    (value.error === null || typeof value.error === 'string') &&
    (value.errorCode === null || (Number.isSafeInteger(value.errorCode) && Number(value.errorCode) > 0)) &&
    typeof value.retryable === 'boolean';
}

export interface AgentStudySyncState {
  sync: AgentStudySync | null;
  checking: boolean;
  busy: boolean;
  error: string;
  permissionBlocked: boolean;
  online: boolean;
  autoSyncEnabled: boolean;
}

interface AgentStudySyncApi {
  getStudySync(sessionId: string, signal: AbortSignal): Promise<AgentStudySync>;
  startStudySync(sessionId: string, signal: AbortSignal, retryUncertain?: boolean, trigger?: 'automatic' | 'manual'): Promise<AgentStudySync>;
}

const retryDelays = [2000, 5000, 15000, 30000, 60000, 300000];
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

export function createAgentStudySyncMonitor(sessionId: string, api: AgentStudySyncApi, preference: {
  getAutoSyncEnabled: () => boolean;
  subscribe?: (listener: () => void) => () => void;
} = { getAutoSyncEnabled: () => false }) {
  const accountVersion = accountSession.getVersion();
  let state: AgentStudySyncState = {
    sync: null, checking: true, busy: false, error: '', permissionBlocked: false, online: isOnline(),
    autoSyncEnabled: preference.getAutoSyncEnabled(),
  };
  let running = false;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  const listeners = new Set<() => void>();

  function isCurrent(request?: AbortController) {
    if (!running || request?.signal.aborted || accountSession.isSwitching()) return false;
    try {
      accountSession.assertCurrent(accountVersion);
      return true;
    } catch {
      return false;
    }
  }

  function publish(next: AgentStudySyncState) {
    if (!isCurrent()) return;
    state = next;
    listeners.forEach((listener) => listener());
  }

  function accept(value: AgentStudySync) {
    if (!isAgentStudySync(value) || value.sessionId !== sessionId) throw new Error('学习同步状态格式异常，请重试');
    publish({ ...state, sync: value, error: '', permissionBlocked: value.status === 'failed' && (value.errorCode === 401 || value.errorCode === 403) });
  }

  function schedule() {
    if (!isCurrent() || !state.online || state.permissionBlocked) return;
    const status = state.sync?.status;
    const automatic = preference.getAutoSyncEnabled() && state.sync?.autoSyncRequested;
    if (status !== 'syncing' && !(automatic && (state.error || status === 'pending' || (status === 'failed' && state.sync?.retryable)))) return;
    const delay = retryDelays[Math.min(attempts++, retryDelays.length - 1)];
    timer = setTimeout(() => { void refresh(); }, delay);
  }

  async function refresh(manual = false, retryUncertain = false) {
    if (!isCurrent() || controller || (!manual && state.permissionBlocked)) return;
    clearTimeout(timer);
    publish({ ...state, online: isOnline() });
    if (!state.online) {
      publish({ ...state, checking: false });
      return;
    }
    const request = new AbortController();
    controller = request;
    publish({ ...state, checking: state.sync === null, busy: true, error: '', permissionBlocked: false });
    try {
      const loaded = await api.getStudySync(sessionId, request.signal);
      if (!isCurrent(request)) return;
      accept(loaded);
      const permissionFailure = loaded.errorCode === 401 || loaded.errorCode === 403;
      const safeRetry = loaded.status === 'pending' ||
        (loaded.status === 'failed' && ((!permissionFailure && loaded.retryable) || (manual && permissionFailure)));
      const confirmedRetry = manual && retryUncertain && loaded.status === 'uncertain';
      // Read the current preference after GET, so disabling it during a request prevents dispatch.
      const automatic = preference.getAutoSyncEnabled() && loaded.autoSyncRequested;
      if ((safeRetry && (manual || automatic)) || confirmedRetry) {
        const started = await api.startStudySync(sessionId, request.signal, confirmedRetry, manual ? 'manual' : 'automatic');
        if (!isCurrent(request)) return;
        accept(started);
      }
      if (state.sync?.status === 'synced') attempts = 0;
    } catch (error) {
      if (!isCurrent(request)) return;
      publish({
        ...state,
        error: error instanceof Error ? error.message : '学习记录同步暂时失败，请重试',
        permissionBlocked: error instanceof ApiError && (error.code === 401 || error.code === 403),
      });
    } finally {
      if (controller === request) controller = null;
      if (isCurrent(request)) {
        publish({ ...state, checking: false, busy: false });
        schedule();
      }
    }
  }

  const recover = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    void refresh();
  };
  const offline = () => {
    clearTimeout(timer);
    publish({ ...state, online: false });
  };
  const preferenceChanged = () => {
    clearTimeout(timer);
    publish({ ...state, autoSyncEnabled: preference.getAutoSyncEnabled() });
    if (preference.getAutoSyncEnabled()) void refresh();
    else schedule();
  };

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    retry: (retryUncertain = false) => refresh(true, retryUncertain),
    start() {
      running = true;
      const unsubscribe = preference.subscribe?.(preferenceChanged);
      window.addEventListener('online', recover);
      window.addEventListener('offline', offline);
      window.addEventListener('focus', recover);
      document.addEventListener('visibilitychange', recover);
      void refresh();
      return () => {
        running = false;
        unsubscribe?.();
        controller?.abort();
        controller = null;
        clearTimeout(timer);
        window.removeEventListener('online', recover);
        window.removeEventListener('offline', offline);
        window.removeEventListener('focus', recover);
        document.removeEventListener('visibilitychange', recover);
      };
    },
  };
}
