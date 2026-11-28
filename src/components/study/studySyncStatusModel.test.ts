import { describe, expect, it } from 'vitest';
import { getStudySyncStatusView, type StudySyncStatusInput } from './studySyncStatusModel';

const synced: StudySyncStatusInput = {
  syncing: false,
  prepared: true,
  hasSavedProgress: true,
  pendingCount: 0,
  needsFullPull: false,
  result: { upload: 'synced', download: 'synced', pendingCount: 0, needsFullPull: false, errors: [] },
  initializationFailed: false,
  online: true,
  retryAfter: 0,
  now: 1000,
};

describe('learning sync status presentation', () => {
  it('hides a synchronized status and does not invent a failure during the first load', () => {
    expect(getStudySyncStatusView(synced)).toBeNull();
    expect(getStudySyncStatusView({
      ...synced, prepared: false, hasSavedProgress: false, needsFullPull: true, result: undefined,
    })).toBeNull();
  });

  it.each([
    [{ syncing: true }, '正在同步学习记录…'],
    [{ pendingCount: 2 }, '已保存本地，将自动同步'],
    [{ needsFullPull: true }, '学习记录正在核对'],
  ] satisfies [Partial<StudySyncStatusInput>, string][])(
    'keeps ordinary progress passive: %j', (patch, label) => {
      expect(getStudySyncStatusView({ ...synced, ...patch })).toMatchObject({ label, showRetry: false });
    },
  );

  it('offers retry for an explicit failed sync and hides it after background recovery', () => {
    const failed = { ...synced, result: { ...synced.result!, download: 'failed' as const, errors: [new Error('offline')] } };
    expect(getStudySyncStatusView(failed)).toMatchObject({
      label: '同步暂时失败，将自动重试', showRetry: true, retryDisabled: false, retryLabel: '重试同步',
    });
    expect(getStudySyncStatusView(synced)).toBeNull();
  });

  it('does not promise automatic backoff for an exception outside the sync engine', () => {
    expect(getStudySyncStatusView({ ...synced, failure: 'sync' })).toMatchObject({
      label: '同步暂时失败，请稍后重试', showRetry: true,
    });
  });

  it('shows permission recovery without promising progress that was never saved', () => {
    const result = { ...synced.result!, upload: 'failed' as const, pauseReason: 'permission' as const };
    expect(getStudySyncStatusView({ ...synced, result })).toMatchObject({
      label: '权限不足，进度已保存本地；权限恢复后可重试', showRetry: true,
    });
    expect(getStudySyncStatusView({ ...synced, result, hasSavedProgress: false })?.label).toBe('权限不足，权限恢复后可重试');
  });

  it.each([
    { initializationFailed: true },
    { failure: 'storage' as const },
  ])('shows storage failure without a saved-progress assurance: %j', patch => {
    const view = getStudySyncStatusView({ ...synced, ...patch, pendingCount: 2 });
    expect(view).toMatchObject({ label: '学习数据暂时无法保存', showRetry: true });
    expect(view?.label).not.toContain('已保存');
  });

  it('hides a previous failure and its retry button while recovery is running', () => {
    expect(getStudySyncStatusView({
      ...synced, syncing: true, initializationFailed: true, failure: 'sync',
    })).toMatchObject({ label: '正在同步学习记录…', showRetry: false });
  });

  it('disables manual retry until the exact cooldown deadline', () => {
    const failed = { ...synced, failure: 'sync' as const, retryAfter: 61_000 };
    expect(getStudySyncStatusView(failed)).toMatchObject({ retryDisabled: true, retryLabel: '重试同步（60 秒）' });
    expect(getStudySyncStatusView({ ...failed, now: 60_999 })).toMatchObject({ retryDisabled: true, retryLabel: '重试同步（1 秒）' });
    expect(getStudySyncStatusView({ ...failed, now: 61_000 })).toMatchObject({ retryDisabled: false, retryLabel: '重试同步' });
  });

  it('disables offline retries and distinguishes permission recovery from automatic recovery', () => {
    expect(getStudySyncStatusView({ ...synced, failure: 'sync', online: false })).toMatchObject({
      retryDisabled: true, detail: '当前处于离线状态，联网后将自动同步。',
    });
    expect(getStudySyncStatusView({
      ...synced, online: false, result: { ...synced.result!, pauseReason: 'permission' },
    })).toMatchObject({ retryDisabled: true, detail: '联网且权限恢复后可重试。' });
  });
});
