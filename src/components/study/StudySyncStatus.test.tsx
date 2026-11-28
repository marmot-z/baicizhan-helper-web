import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudySyncResult } from '../../services/study/syncEngine';
import StudySyncStatus from './StudySyncStatus';

const fixture = vi.hoisted(() => ({
  bookId: 410 as number | undefined,
  syncing: false,
  result: undefined as StudySyncResult | undefined,
  failure: undefined as 'storage' | 'sync' | undefined,
  retryAfter: 0,
  pending: 0,
  prepared: true,
  needsFullPull: false,
}));

vi.mock('../../stores/studyStore', () => ({
  getStudySyncScopeKey: () => 'test-scope',
  useStudyStore: (selector: (state: unknown) => unknown) => selector({
    studyPlan: fixture.bookId ? { book_id: fixture.bookId } : undefined,
    syncingBookId: fixture.syncing ? fixture.bookId : null,
    syncResults: fixture.result && fixture.bookId ? { [fixture.bookId]: fixture.result } : {},
    syncFailures: { 'test-scope': fixture.failure },
    manualSyncRetryAfter: { 'test-scope': fixture.retryAfter },
  }),
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({ accountStorageId: 'test-account', token: 'test-token' }),
}));
vi.mock('../../services/study/recordStore', () => ({
  studyRecordStore: {
    getSnapshot: () => ({
      books: {
        410: {
          totalRecords: fixture.prepared ? { 1: { topicId: 1 } } : {},
          pendingDoneQueue: Array.from({ length: fixture.pending }),
          inflightBatch: null,
          syncMeta: { lastPulledAt: fixture.prepared ? 100 : 0, needsFullPull: fixture.needsFullPull },
        },
      },
    }),
  },
}));

beforeEach(() => {
  Object.assign(fixture, {
    bookId: 410, syncing: false, result: undefined, failure: undefined,
    retryAfter: 0, pending: 0, prepared: true, needsFullPull: false,
  });
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('learning sync status markup', () => {
  it('renders nothing after success or before the first load has a result', () => {
    expect(renderToStaticMarkup(<StudySyncStatus />)).toBe('');
    fixture.prepared = false;
    fixture.needsFullPull = true;
    expect(renderToStaticMarkup(<StudySyncStatus />)).toBe('');
  });

  it.each([
    [{ syncing: true }, '正在同步学习记录…'],
    [{ pending: 2 }, '已保存本地，将自动同步'],
    [{ needsFullPull: true }, '学习记录正在核对'],
  ])('does not render a button for ordinary progress: %j', (patch, text) => {
    Object.assign(fixture, patch);
    const markup = renderToStaticMarkup(<StudySyncStatus />);
    expect(markup).toContain(text);
    expect(markup).toContain('aria-live="polite"');
    expect(markup).not.toContain('<button');
    expect(markup).not.toContain('立即同步');
  });

  it('renders a cooldown-disabled retry only for a failure and removes stale errors on recovery', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    fixture.failure = 'sync';
    fixture.retryAfter = 61_000;
    const markup = renderToStaticMarkup(<StudySyncStatus />);
    expect(markup).toContain('同步暂时失败，请稍后重试');
    expect(markup).toContain('重试同步（60 秒）');
    expect(markup).toContain('disabled=""');
    fixture.failure = undefined;
    expect(renderToStaticMarkup(<StudySyncStatus />)).toBe('');
  });

  it('disables offline recovery without claiming a permission pause resumes automatically', () => {
    vi.stubGlobal('navigator', { onLine: false });
    fixture.result = {
      upload: 'failed', download: 'pending', errors: [],
      pendingCount: 0, needsFullPull: true, pauseReason: 'permission',
    };
    const markup = renderToStaticMarkup(<StudySyncStatus />);
    expect(markup).toContain('联网且权限恢复后可重试');
    expect(markup).toContain('disabled=""');
    expect(markup).not.toContain('联网后将自动同步');
  });

  it('renders an honest storage failure instead of a saved-progress assurance', () => {
    fixture.failure = 'storage';
    fixture.pending = 2;
    const markup = renderToStaticMarkup(<StudySyncStatus />);
    expect(markup).toContain('学习数据暂时无法保存');
    expect(markup).toContain('重试同步');
    expect(markup).not.toContain('已保存');
  });
});
