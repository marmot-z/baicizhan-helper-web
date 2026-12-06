import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./learningAgentService', () => ({ learningAgentService: { getAccess: vi.fn() } }));
import { createLearningAccessMonitor } from './learningAccess';
import type { LearningAgentAccess } from './learningAgentService';

describe('learning membership monitor', () => {
  let focus: EventTarget;
  let stop: (() => void) | undefined;
  const allowed = (milliseconds = 1000): LearningAgentAccess => ({ allowed: true, expiresAt: new Date(Date.now() + milliseconds).toISOString() });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T04:00:00Z'));
    focus = new EventTarget();
    vi.stubGlobal('window', focus);
  });
  afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('starts closed, expires promptly, and refreshes renewal when the page regains focus', async () => {
    const load = vi.fn().mockResolvedValueOnce(allowed()).mockResolvedValueOnce({ allowed: false, expiresAt: null });
    const monitor = createLearningAccessMonitor(load);
    expect(monitor.getSnapshot()).toMatchObject({ access: null, checking: true });
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().access?.allowed).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(monitor.getSnapshot().access?.allowed).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
    load.mockResolvedValueOnce(allowed());
    focus.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().access?.allowed).toBe(true);
  });

  it('preserves request failures for retry and never grants access using a failed or stale response', async () => {
    let resolveOld!: (access: LearningAgentAccess) => void;
    const load = vi.fn().mockImplementationOnce(() => new Promise<LearningAgentAccess>((resolve) => { resolveOld = resolve; }))
      .mockRejectedValueOnce(new Error('助手代理暂时不可用')).mockResolvedValueOnce(allowed());
    const monitor = createLearningAccessMonitor(load);
    stop = monitor.start();
    await monitor.refresh();
    expect(monitor.getSnapshot()).toEqual({ access: null, checking: false, error: '助手代理暂时不可用' });
    resolveOld(allowed());
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().access).toBeNull();
    await monitor.refresh();
    expect(monitor.getSnapshot().access?.allowed).toBe(true);
  });

  it('aborts on account cleanup and prevents the previous account response from publishing', async () => {
    let resolve!: (access: LearningAgentAccess) => void;
    const load = vi.fn<(signal: AbortSignal) => Promise<LearningAgentAccess>>(() => new Promise((done) => { resolve = done; }));
    const monitor = createLearningAccessMonitor(load);
    stop = monitor.start();
    stop();
    expect(load.mock.calls[0][0].aborted).toBe(true);
    resolve(allowed());
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().access).toBeNull();
    const otherAccount = createLearningAccessMonitor(vi.fn().mockResolvedValue({ allowed: false, expiresAt: null }));
    stop = otherAccount.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(otherAccount.getSnapshot().access?.allowed).toBe(false);
  });

  it('handles memberships longer than the maximum timer delay and rejects expired access responses', async () => {
    const expiresAt = allowed(3_000_000_000).expiresAt;
    const load = vi.fn().mockResolvedValue({ allowed: true, expiresAt });
    const monitor = createLearningAccessMonitor(load);
    stop = monitor.start();
    await vi.advanceTimersByTimeAsync(2_147_483_647);
    expect(monitor.getSnapshot().access?.allowed).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(852_516_353);
    expect(monitor.getSnapshot().access?.allowed).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
