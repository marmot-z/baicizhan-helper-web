import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./api', () => ({ ApiError: class ApiError extends Error {
  readonly code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
} }));
import { ApiError } from './api';
import { accountSession } from './accountSession';
import { createAgentStudySyncMonitor, isAgentStudySync } from './learningAgentSync';
import type { AgentStudySync } from './learningAgentSync';

const snapshot = (status: AgentStudySync['status'], patch: Partial<AgentStudySync> = {}): AgentStudySync => ({
  sessionId: 'session-1', status, totalWords: 3, autoSyncRequested: true, lastAttemptAt: null, syncedAt: null, error: null, errorCode: null,
  retryable: status === 'pending' || status === 'failed', ...patch,
});

describe('Agent study sync monitor', () => {
  let browser: EventTarget;
  let page: EventTarget & { visibilityState: string };
  let network: { onLine: boolean };
  let stop: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    accountSession.invalidate();
    accountSession.setSwitching(false);
    browser = new EventTarget();
    page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    network = { onLine: true };
    vi.stubGlobal('window', browser);
    vi.stubGlobal('document', page);
    vi.stubGlobal('navigator', network);
  });
  afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('defaults off, never posts on lifecycle recovery, and permits an explicit manual sync', async () => {
    const api = {
      getStudySync: vi.fn().mockResolvedValue(snapshot('pending')),
      startStudySync: vi.fn().mockResolvedValue(snapshot('syncing')),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(600_000);
    for (const event of ['online', 'focus']) {
      browser.dispatchEvent(new Event(event));
      await vi.advanceTimersByTimeAsync(0);
    }
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(api.startStudySync).not.toHaveBeenCalled();
    expect(monitor.getSnapshot().autoSyncEnabled).toBe(false);
    await monitor.retry();
    expect(api.startStudySync).toHaveBeenCalledWith('session-1', expect.any(AbortSignal), false, 'manual');
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.startStudySync).toHaveBeenCalledTimes(1);
  });

  it('never backfills batches completed with automatic sync off after enabling the preference', async () => {
    const api = {
      getStudySync: vi.fn().mockResolvedValue(snapshot('pending', { autoSyncRequested: false })),
      startStudySync: vi.fn(),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(600_000);
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.startStudySync).not.toHaveBeenCalled();
  });

  it('checks the live preference after GET and stops scheduled upload retries when disabled', async () => {
    let enabled = true;
    let changed = () => {};
    let release: (value: AgentStudySync) => void = () => {};
    const api = {
      getStudySync: vi.fn().mockImplementationOnce(() => new Promise<AgentStudySync>((resolve) => { release = resolve; }))
        .mockResolvedValue(snapshot('failed')),
      startStudySync: vi.fn().mockResolvedValue(snapshot('failed')),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api, {
      getAutoSyncEnabled: () => enabled,
      subscribe: (listener) => { changed = listener; return () => {}; },
    });
    stop = monitor.start();
    enabled = false;
    changed();
    release(snapshot('pending'));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(api.startStudySync).not.toHaveBeenCalled();
    enabled = true;
    changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.startStudySync).toHaveBeenCalledTimes(1);
    enabled = false;
    changed();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(api.startStudySync).toHaveBeenCalledTimes(1);
  });

  it('resumes a pending completed session, polls progress, and stops after success', async () => {
    const api = {
      getStudySync: vi.fn().mockResolvedValueOnce(snapshot('pending')).mockResolvedValue(snapshot('synced')),
      startStudySync: vi.fn().mockResolvedValue(snapshot('syncing')),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.startStudySync).toHaveBeenCalledWith('session-1', expect.any(AbortSignal), false, 'automatic');
    expect(monitor.getSnapshot().sync?.status).toBe('syncing');
    await vi.advanceTimersByTimeAsync(2000);
    expect(monitor.getSnapshot().sync?.status).toBe('synced');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(api.getStudySync).toHaveBeenCalledTimes(2);
    expect(api.startStudySync).toHaveBeenCalledTimes(1);
  });

  it('backs off safe failures and retains saved progress while offline', async () => {
    const api = {
      getStudySync: vi.fn().mockResolvedValue(snapshot('failed')),
      startStudySync: vi.fn().mockRejectedValue(new Error('暂时无法连接')),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    for (const delay of [2000, 5000, 15000, 30000, 60000, 300000]) {
      const previous = api.getStudySync.mock.calls.length;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(api.getStudySync).toHaveBeenCalledTimes(previous);
      await vi.advanceTimersByTimeAsync(1);
      expect(api.getStudySync).toHaveBeenCalledTimes(previous + 1);
    }
    network.onLine = false;
    browser.dispatchEvent(new Event('offline'));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(monitor.getSnapshot()).toMatchObject({ sync: { status: 'failed' }, online: false });
    const previous = api.getStudySync.mock.calls.length;
    network.onLine = true;
    browser.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getStudySync).toHaveBeenCalledTimes(previous + 1);
  });

  it('never automatically retries an uncertain upload, including focus and online recovery', async () => {
    const api = {
      getStudySync: vi.fn().mockResolvedValue(snapshot('uncertain')),
      startStudySync: vi.fn().mockResolvedValue(snapshot('syncing')),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(600_000);
    browser.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    await monitor.retry();
    expect(api.startStudySync).not.toHaveBeenCalled();
    await monitor.retry(true);
    expect(api.startStudySync).toHaveBeenCalledWith('session-1', expect.any(AbortSignal), true, 'manual');
  });

  it.each([401, 403])('pauses after permission error %i until an explicit retry', async (code) => {
    const api = {
      getStudySync: vi.fn().mockRejectedValueOnce(new ApiError(code, '权限已失效')).mockResolvedValue(snapshot('synced')),
      startStudySync: vi.fn(),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(600_000);
    browser.dispatchEvent(new Event('focus'));
    browser.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getStudySync).toHaveBeenCalledTimes(1);
    expect(monitor.getSnapshot().permissionBlocked).toBe(true);
    await monitor.retry();
    expect(monitor.getSnapshot()).toMatchObject({ sync: { status: 'synced' }, permissionBlocked: false });
  });

  it.each([401, 403])('pauses persisted permission failure %i and permits a manual retry after recovery', async (code) => {
    const api = {
      getStudySync: vi.fn().mockResolvedValue(snapshot('failed', { errorCode: code, retryable: false })),
      startStudySync: vi.fn().mockResolvedValue(snapshot('synced')),
    };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(600_000);
    browser.dispatchEvent(new Event('focus'));
    browser.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getStudySync).toHaveBeenCalledTimes(1);
    expect(api.startStudySync).not.toHaveBeenCalled();
    expect(monitor.getSnapshot().permissionBlocked).toBe(true);
    await monitor.retry();
    expect(api.startStudySync).toHaveBeenCalledWith('session-1', expect.any(AbortSignal), false, 'manual');
    expect(monitor.getSnapshot()).toMatchObject({ sync: { status: 'synced' }, permissionBlocked: false });
  });

  it('does not upload historical sessions or terminal failures', async () => {
    for (const value of [snapshot('not_applicable'), snapshot('failed', { errorCode: 422, retryable: false })]) {
      const api = { getStudySync: vi.fn().mockResolvedValue(value), startStudySync: vi.fn() };
      const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
      stop = monitor.start();
      await vi.advanceTimersByTimeAsync(600_000);
      expect(api.getStudySync).toHaveBeenCalledTimes(1);
      expect(api.startStudySync).not.toHaveBeenCalled();
      stop();
    }
  });

  it('rejects mismatched responses and never sends them to the upload endpoint', async () => {
    const api = { getStudySync: vi.fn().mockResolvedValue(snapshot('pending', { sessionId: 'other' })), startStudySync: vi.fn() };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot()).toMatchObject({ sync: null, error: '学习同步状态格式异常，请重试' });
    expect(api.startStudySync).not.toHaveBeenCalled();
  });

  it('discards previous-account responses and cancels requests on cleanup', async () => {
    let resolve!: (value: AgentStudySync) => void;
    const getStudySync = vi.fn<(sessionId: string, signal: AbortSignal) => Promise<AgentStudySync>>(
      () => new Promise((done) => { resolve = done; }),
    );
    const api = { getStudySync, startStudySync: vi.fn() };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    accountSession.invalidate();
    resolve(snapshot('pending'));
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().sync).toBeNull();
    expect(api.startStudySync).not.toHaveBeenCalled();
    stop();
    const other = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = other.start();
    stop();
    expect(getStudySync.mock.calls[1][1].aborted).toBe(true);
  });

  it('can restart after Strict Mode cleanup without retaining an aborted request', async () => {
    const api = { getStudySync: vi.fn().mockResolvedValue(snapshot('pending')), startStudySync: vi.fn().mockResolvedValue(snapshot('synced')) };
    const monitor = createAgentStudySyncMonitor('session-1', api, { getAutoSyncEnabled: () => true });
    stop = monitor.start();
    stop();
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().sync?.status).toBe('synced');
    expect(api.startStudySync).toHaveBeenCalledTimes(1);
  });
});

describe('Agent sync response validation', () => {
  it('rejects missing fields, invalid timestamps and malformed statuses', () => {
    expect(isAgentStudySync(snapshot('synced'))).toBe(true);
    for (const value of [{}, snapshot('synced', { totalWords: -1 }), snapshot('synced', { syncedAt: 'invalid' }),
      { ...snapshot('pending'), status: ['pending'] }, { ...snapshot('pending'), retryable: 'true' }]) {
      expect(isAgentStudySync(value)).toBe(false);
    }
  });
});
