import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./api', () => ({ ApiError: class ApiError extends Error {
  readonly code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
} }));
import { ApiError } from './api';
import { accountSession } from './accountSession';
import { createProgressImportMonitor, isProgressImportBusy, isProgressImportJob } from './learningAgentProgressImport';
import type { ProgressImportJob } from './learningAgentProgressImport';

const book = { bookId: 77, bookRevision: 2 };
const job = (status: ProgressImportJob['status'], patch: Partial<ProgressImportJob> = {}): ProgressImportJob => ({
  ...book, status,
  result: status === 'completed' ? { importedCount: 8, existingCount: 4, killedCount: 2, skippedCount: 1 } : null,
  error: status === 'failed' ? '获取单词资料失败' : null,
  ...patch,
});

describe('background progress import monitor', () => {
  let browser: EventTarget;
  let page: EventTarget;
  let network: { onLine: boolean };
  let stop: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    accountSession.invalidate();
    accountSession.setSwitching(false);
    browser = new EventTarget();
    page = new EventTarget();
    network = { onLine: true };
    vi.stubGlobal('window', browser);
    vi.stubGlobal('document', page);
    vi.stubGlobal('navigator', network);
  });
  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('checks state without starting an import and starts only on explicit synchronization', async () => {
    const api = {
      getProgressImport: vi.fn().mockResolvedValue(job('idle')),
      startProgressImport: vi.fn().mockResolvedValue(job('syncing')),
    };
    const completed = vi.fn().mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    expect(isProgressImportBusy(monitor.getSnapshot())).toBe(true);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.getProgressImport).toHaveBeenCalledTimes(1);
    expect(api.startProgressImport).not.toHaveBeenCalled();
    expect(isProgressImportBusy(monitor.getSnapshot())).toBe(false);
    await monitor.synchronize();
    expect(api.startProgressImport).toHaveBeenCalledWith(book, expect.any(AbortSignal));
    expect(isProgressImportBusy(monitor.getSnapshot())).toBe(true);
    expect(completed).not.toHaveBeenCalled();
  });

  it('recovers a running background import, refreshes the profile once and stops polling on completion', async () => {
    const api = {
      getProgressImport: vi.fn().mockResolvedValueOnce(job('syncing')).mockResolvedValue(job('completed')),
      startProgressImport: vi.fn(),
    };
    const completed = vi.fn().mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(1999);
    expect(api.getProgressImport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(monitor.getSnapshot().job).toEqual(job('completed'));
    expect(completed).toHaveBeenCalledTimes(1);
    expect(isProgressImportBusy(monitor.getSnapshot())).toBe(false);
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.getProgressImport).toHaveBeenCalledTimes(3);
    expect(completed).toHaveBeenCalledTimes(1);
    expect(api.startProgressImport).not.toHaveBeenCalled();
  });

  it('shares a pending click and reconciles an interrupted POST through GET without reposting', async () => {
    let rejectStart!: (error: Error) => void;
    const api = {
      getProgressImport: vi.fn().mockResolvedValueOnce(job('idle')).mockResolvedValue(job('completed')),
      startProgressImport: vi.fn().mockImplementation(() => new Promise<ProgressImportJob>((_, reject) => { rejectStart = reject; })),
    };
    const completed = vi.fn().mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    const first = monitor.synchronize();
    await monitor.synchronize();
    expect(api.startProgressImport).toHaveBeenCalledTimes(1);
    rejectStart(new Error('请求连接已断开'));
    await first;
    expect(monitor.getSnapshot().error).toBe('请求连接已断开');
    await vi.advanceTimersByTimeAsync(2000);
    expect(monitor.getSnapshot().job?.status).toBe('completed');
    expect(api.startProgressImport).toHaveBeenCalledTimes(1);
    expect(completed).toHaveBeenCalledTimes(1);
  });

  it('stops observing when unmounted without issuing a backend cancellation', async () => {
    let resolve!: (value: ProgressImportJob) => void;
    let signal!: AbortSignal;
    const api = {
      getProgressImport: vi.fn().mockImplementation((_, requestSignal: AbortSignal) => {
        signal = requestSignal;
        return new Promise<ProgressImportJob>((done) => { resolve = done; });
      }),
      startProgressImport: vi.fn(),
    };
    const completed = vi.fn().mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    stop = monitor.start();
    stop();
    stop = undefined;
    expect(signal.aborted).toBe(true);
    resolve(job('completed'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(monitor.getSnapshot().job).toBeNull();
    expect(completed).not.toHaveBeenCalled();
    expect(api.startProgressImport).not.toHaveBeenCalled();
  });

  it('discards late results after an account change and never refreshes another account', async () => {
    let resolve!: (value: ProgressImportJob) => void;
    const api = {
      getProgressImport: vi.fn().mockImplementation(() => new Promise<ProgressImportJob>((done) => { resolve = done; })),
      startProgressImport: vi.fn(),
    };
    const completed = vi.fn().mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    stop = monitor.start();
    accountSession.invalidate();
    resolve(job('completed'));
    await vi.advanceTimersByTimeAsync(30_000);
    browser.dispatchEvent(new Event('focus'));
    expect(monitor.getSnapshot().job).toBeNull();
    expect(api.getProgressImport).toHaveBeenCalledTimes(1);
    expect(completed).not.toHaveBeenCalled();
  });

  it('rejects another book revision instead of publishing its results', async () => {
    const api = {
      getProgressImport: vi.fn().mockResolvedValue(job('completed', { bookRevision: 1 })),
      startProgressImport: vi.fn(),
    };
    const completed = vi.fn().mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().error).toContain('格式异常');
    expect(monitor.getSnapshot().job).toBeNull();
    expect(completed).not.toHaveBeenCalled();
  });

  it.each([401, 403])('pauses polling after permission failure %i and allows a manual status retry', async (code) => {
    const api = {
      getProgressImport: vi.fn().mockResolvedValueOnce(job('syncing'))
        .mockRejectedValueOnce(new ApiError(code, '权限已失效')).mockResolvedValue(job('completed')),
      startProgressImport: vi.fn(),
    };
    const completed = vi.fn().mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(60_000);
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getProgressImport).toHaveBeenCalledTimes(2);
    expect(monitor.getSnapshot().error).toBe('权限已失效');
    await monitor.refresh();
    expect(monitor.getSnapshot().job?.status).toBe('completed');
    expect(completed).toHaveBeenCalledTimes(1);
    expect(api.startProgressImport).not.toHaveBeenCalled();
  });

  it('recovers status after coming online and retries failed imports only on a click', async () => {
    const api = {
      getProgressImport: vi.fn().mockResolvedValue(job('failed')),
      startProgressImport: vi.fn().mockResolvedValue(job('syncing')),
    };
    const monitor = createProgressImportMonitor(book, api, vi.fn().mockResolvedValue(undefined));
    network.onLine = false;
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().error).toContain('离线');
    expect(api.getProgressImport).not.toHaveBeenCalled();
    network.onLine = true;
    browser.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(monitor.getSnapshot().job?.status).toBe('failed');
    expect(api.startProgressImport).not.toHaveBeenCalled();
    await monitor.synchronize();
    expect(monitor.getSnapshot().job?.status).toBe('syncing');
    expect(api.startProgressImport).toHaveBeenCalledTimes(1);
  });

  it('keeps completion visible when profile refresh fails, then retries refresh on focus', async () => {
    const api = { getProgressImport: vi.fn().mockResolvedValue(job('completed')), startProgressImport: vi.fn() };
    const completed = vi.fn().mockRejectedValueOnce(new Error('网络异常')).mockResolvedValue(undefined);
    const monitor = createProgressImportMonitor(book, api, completed);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot()).toMatchObject({ job: { status: 'completed' }, error: '百词斩进度已同步，学习档案刷新失败，请刷新页面。' });
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(completed).toHaveBeenCalledTimes(2);
    expect(monitor.getSnapshot().error).toBe('');
    expect(api.startProgressImport).not.toHaveBeenCalled();
  });

  it('validates status/result consistency and nonnegative safe counts', () => {
    for (const status of ['idle', 'syncing', 'completed', 'failed'] as const) expect(isProgressImportJob(job(status))).toBe(true);
    expect(isProgressImportJob(job('syncing', { result: job('completed').result }))).toBe(false);
    expect(isProgressImportJob(job('completed', { result: null }))).toBe(false);
    expect(isProgressImportJob(job('failed', { error: null }))).toBe(false);
    for (const count of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(isProgressImportJob(job('completed', { result: { ...job('completed').result!, importedCount: count } }))).toBe(false);
    }
    expect(isProgressImportJob(job('completed', { result: { importedCount: 0, existingCount: 0, killedCount: 1, skippedCount: 0 } }))).toBe(false);
  });

  it('does not display an old completed result on load and expires each fresh result after ten seconds', async () => {
    const api = { getProgressImport: vi.fn().mockResolvedValue(job('completed')), startProgressImport: vi.fn().mockResolvedValue(job('completed')) };
    const monitor = createProgressImportMonitor(book, api, vi.fn().mockResolvedValue(undefined));
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().feedback).toBeNull();

    await monitor.synchronize();
    expect(monitor.getSnapshot().feedback?.status).toBe('completed');
    await vi.advanceTimersByTimeAsync(9000);
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(999);
    expect(monitor.getSnapshot().feedback?.status).toBe('completed');
    await vi.advanceTimersByTimeAsync(1);
    expect(monitor.getSnapshot().feedback).toBeNull();
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().feedback).toBeNull();

    await monitor.synchronize();
    expect(api.startProgressImport).toHaveBeenCalledTimes(2);
    expect(monitor.getSnapshot().feedback?.status).toBe('completed');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(monitor.getSnapshot().feedback).toBeNull();
  });

  it('blocks rapid repeated clicks for two seconds even when the first request completes immediately', async () => {
    const api = { getProgressImport: vi.fn().mockResolvedValue(job('idle')), startProgressImport: vi.fn().mockResolvedValue(job('completed')) };
    const monitor = createProgressImportMonitor(book, api, vi.fn().mockResolvedValue(undefined));
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    await monitor.synchronize();
    expect(monitor.getSnapshot().coolingDown).toBe(true);
    await monitor.synchronize();
    await vi.advanceTimersByTimeAsync(1999);
    await monitor.synchronize();
    expect(api.startProgressImport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(monitor.getSnapshot().coolingDown).toBe(false);
    await monitor.synchronize();
    expect(api.startProgressImport).toHaveBeenCalledTimes(2);
  });

  it('gives a newer click its own ten-second result lifetime', async () => {
    const api = { getProgressImport: vi.fn().mockResolvedValue(job('idle')), startProgressImport: vi.fn().mockResolvedValue(job('completed')) };
    const monitor = createProgressImportMonitor(book, api, vi.fn().mockResolvedValue(undefined));
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    await monitor.synchronize();
    await vi.advanceTimersByTimeAsync(9000);
    await monitor.synchronize();
    await vi.advanceTimersByTimeAsync(1000);
    expect(monitor.getSnapshot().feedback?.status).toBe('completed');
    await vi.advanceTimersByTimeAsync(8999);
    expect(monitor.getSnapshot().feedback?.status).toBe('completed');
    await vi.advanceTimersByTimeAsync(1);
    expect(monitor.getSnapshot().feedback).toBeNull();
  });

  it('keeps an active import visible until its result, then expires failures without reviving them on focus', async () => {
    const api = {
      getProgressImport: vi.fn().mockResolvedValueOnce(job('idle')).mockResolvedValue(job('syncing')),
      startProgressImport: vi.fn().mockResolvedValue(job('syncing')),
    };
    const monitor = createProgressImportMonitor(book, api, vi.fn().mockResolvedValue(undefined));
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    await monitor.synchronize();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(monitor.getSnapshot().feedback?.status).toBe('syncing');
    expect(isProgressImportBusy(monitor.getSnapshot())).toBe(true);
    api.getProgressImport.mockResolvedValue(job('failed'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(monitor.getSnapshot().feedback).toEqual({ status: 'failed', error: '获取单词资料失败' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(monitor.getSnapshot().feedback).toBeNull();
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().feedback).toBeNull();
  });
});
