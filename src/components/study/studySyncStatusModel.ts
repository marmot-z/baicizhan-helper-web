import type { StudySyncResult } from '../../services/study/syncEngine';

export interface StudySyncStatusInput {
  syncing: boolean;
  prepared: boolean;
  hasSavedProgress: boolean;
  pendingCount: number;
  needsFullPull: boolean;
  result?: StudySyncResult;
  failure?: 'storage' | 'sync';
  initializationFailed: boolean;
  online: boolean;
  retryAfter: number;
  now: number;
}

export interface StudySyncStatusView {
  label: string;
  detail?: string;
  showRetry: boolean;
  retryDisabled: boolean;
  retryLabel: string;
}

export function getStudySyncStatusView(input: StudySyncStatusInput): StudySyncStatusView | null {
  const permissionPaused = input.result?.pauseReason === 'permission';
  const storageFailed = input.initializationFailed || input.failure === 'storage';
  const syncFailed = input.failure === 'sync' || input.result?.upload === 'failed'
    || input.result?.download === 'failed' || Boolean(input.result?.errors.length);
  let label: string;
  let showRetry = false;

  if (input.syncing) {
    label = '正在同步学习记录…';
  } else if (storageFailed) {
    label = '学习数据暂时无法保存';
    showRetry = true;
  } else if (permissionPaused) {
    label = input.hasSavedProgress
      ? '权限不足，进度已保存本地；权限恢复后可重试'
      : '权限不足，权限恢复后可重试';
    showRetry = true;
  } else if (syncFailed) {
    label = input.failure === 'sync' ? '同步暂时失败，请稍后重试' : '同步暂时失败，将自动重试';
    showRetry = true;
  } else if (input.pendingCount > 0) {
    label = '已保存本地，将自动同步';
  } else if (input.prepared && input.needsFullPull) {
    label = '学习记录正在核对';
  } else {
    // An unfinished first load is not evidence of a failure.
    return null;
  }

  const seconds = Math.max(0, Math.ceil((input.retryAfter - input.now) / 1000));
  return {
    label,
    showRetry,
    retryDisabled: !input.online || seconds > 0,
    retryLabel: seconds > 0 ? `重试同步（${seconds} 秒）` : '重试同步',
    ...(!input.online ? {
      detail: permissionPaused ? '联网且权限恢复后可重试。'
        : storageFailed ? '当前处于离线状态，请联网后重试。'
          : '当前处于离线状态，联网后将自动同步。',
    } : {}),
  };
}
