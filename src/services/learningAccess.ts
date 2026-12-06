import { learningAgentService } from './learningAgentService';
import type { LearningAgentAccess } from './learningAgentService';

export interface LearningAccessState {
  access: LearningAgentAccess | null;
  checking: boolean;
  error: string;
}

export function createLearningAccessMonitor(load = learningAgentService.getAccess) {
  let state: LearningAccessState = { access: null, checking: true, error: '' };
  let running = false;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  function publish(next: LearningAccessState) {
    state = next;
    listeners.forEach((listener) => listener());
  }

  function scheduleExpiry() {
    clearTimeout(timer);
    if (!running || !state.access?.allowed || !state.access.expiresAt) return;
    const remaining = Date.parse(state.access.expiresAt) - Date.now();
    if (remaining <= 0) {
      publish({ ...state, access: { ...state.access, allowed: false } });
      void refresh();
      return;
    }
    timer = setTimeout(scheduleExpiry, Math.min(remaining, 2_147_483_647));
  }

  async function refresh() {
    if (!running) return;
    controller?.abort();
    const request = new AbortController();
    controller = request;
    // A backgrounded tab may return after the expiry timer was throttled.
    const access = state.access?.expiresAt && Date.parse(state.access.expiresAt) <= Date.now()
      ? { ...state.access, allowed: false } : state.access;
    publish({ access, checking: access === null, error: '' });
    try {
      const loaded = await load(request.signal);
      if (!running || request.signal.aborted) return;
      const allowed = loaded.allowed && loaded.expiresAt !== null && Date.parse(loaded.expiresAt) > Date.now();
      publish({ access: { ...loaded, allowed }, checking: false, error: '' });
      scheduleExpiry();
    } catch (error) {
      if (!running || request.signal.aborted) return;
      clearTimeout(timer);
      publish({ access: null, checking: false, error: error instanceof Error ? error.message : '会员权限查询失败，请重试' });
    }
  }

  const onFocus = () => { void refresh(); };
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh,
    start() {
      running = true;
      window.addEventListener('focus', onFocus);
      void refresh();
      return () => {
        running = false;
        controller?.abort();
        clearTimeout(timer);
        window.removeEventListener('focus', onFocus);
      };
    },
  };
}
