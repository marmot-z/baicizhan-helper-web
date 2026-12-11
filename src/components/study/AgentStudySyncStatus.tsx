import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { learningAgentService } from '../../services/learningAgentService';
import { useSettingsStore } from '../../stores/settingsStore';
import { createAgentStudySyncMonitor } from '../../services/learningAgentSync';
import type { AgentStudySyncState } from '../../services/learningAgentSync';
import styles from './AgentStudySyncStatus.module.css';

export function AgentStudySyncStatusContent({ state, onRetry }: {
  state: AgentStudySyncState;
  onRetry: (retryUncertain?: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const detailId = useId();
  const [showDetails, setShowDetails] = useState(false);
  const { sync, checking, busy, error, online, permissionBlocked, autoSyncEnabled } = state;
  if (sync?.status === 'not_applicable') return null;

  const uncertain = sync?.status === 'uncertain';
  const synced = sync?.status === 'synced';
  const failed = sync?.status === 'failed' || Boolean(error);
  const message = uncertain ? '同步待确认'
    : synced ? '已同步百词斩'
    : sync?.status === 'syncing' ? '正在同步…'
    : failed ? '同步失败'
    : checking ? '查询同步状态…'
    : !autoSyncEnabled || !sync?.autoSyncRequested ? '尚未同步百词斩'
    : '等待同步百词斩';
  const canRetry = uncertain ? true
    : permissionBlocked || (sync?.status === 'failed' && sync.retryable) || (!sync && Boolean(error)) ||
      (sync?.status === 'pending' && (!autoSyncEnabled || !sync.autoSyncRequested));
  const details = [
    uncertain ? '学习记录已保存，请先在百词斩核对是否收到本次记录。' : error || sync?.error,
    permissionBlocked && '请在登录或会员权限恢复后重试。',
    !online && !synced && (permissionBlocked ? '当前离线，请联网后重试。' : '当前离线，联网后会继续核对同步状态。'),
    sync?.status === 'pending' && (!autoSyncEnabled ? '自动同步已关闭，可手动同步本批学习记录。'
      : !sync.autoSyncRequested && '本批学习未启用自动同步，可手动同步百词斩。'),
  ].filter(Boolean).join(' ');
  const actionLabel = uncertain ? '查看百词斩同步待确认说明' : sync?.status === 'pending' ? '同步本批学习记录到百词斩' : '重试同步本批学习记录到百词斩';

  return (
    <div className={`${styles.status} ${uncertain || failed ? styles.warning : ''}`} role="group" aria-label="百词斩同步" data-pdf-ignore>
      <span className={styles.messageGroup} onMouseEnter={() => setShowDetails(Boolean(details))}
        onMouseLeave={(event) => { if (!event.currentTarget.contains(document.activeElement)) setShowDetails(false); }}
        onBlur={() => setShowDetails(false)} onKeyDown={(event) => { if (event.key === 'Escape') setShowDetails(false); }}>
        <span className={styles.message} role="status" aria-live="polite" aria-atomic="true" tabIndex={details ? 0 : undefined}
          onFocus={() => setShowDetails(Boolean(details))} aria-describedby={details ? detailId : undefined}>
          {synced && <FontAwesomeIcon icon={faCheck} aria-hidden="true" />}
          <span>{message}</span>
        </span>
        {details && <span id={detailId} className={styles.tooltip} role="tooltip" hidden={!showDetails}>{details}</span>}
      </span>
      {canRetry && <><span aria-hidden="true">·</span><button type="button" className={styles.action}
        aria-label={actionLabel} disabled={!uncertain && (busy || !online)} onClick={() => {
        if (uncertain) dialog.current?.showModal();
        else onRetry();
      }}>{uncertain ? '查看' : busy ? '处理中…' : sync?.status === 'pending' ? '同步' : '重试'}</button></>}
      {uncertain && <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} aria-describedby={descriptionId}>
        <h2 id={titleId}>重新同步这批学习记录？</h2>
        <p id={descriptionId}>百词斩可能已经收到这批记录。重新同步可能重复累计学习次数、错误次数和学习时长。请先在百词斩核对，再决定是否重新同步。</p>
        {!online && <p className={styles.dialogNote}>当前离线，请联网后再重试同步。</p>}
        <div className={styles.actions}>
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>取消</button>
          <button type="button" disabled={busy || !online} onClick={() => {
            dialog.current?.close();
            onRetry(true);
          }}>仍要重新同步</button>
        </div>
      </dialog>}
    </div>
  );
}

export default function AgentStudySyncStatus({ sessionId }: { sessionId: string }) {
  const monitor = useMemo(() => createAgentStudySyncMonitor(sessionId, learningAgentService, {
    getAutoSyncEnabled: () => useSettingsStore.getState().agentAutoSyncToBaicizhan,
    subscribe: (listener) => useSettingsStore.subscribe((state, previous) => {
      if (state.agentAutoSyncToBaicizhan !== previous.agentAutoSyncToBaicizhan) listener();
    }),
  }), [sessionId]);
  const state = useSyncExternalStore(monitor.subscribe, monitor.getSnapshot, monitor.getSnapshot);
  useEffect(() => monitor.start(), [monitor]);

  return <AgentStudySyncStatusContent state={state} onRetry={(retryUncertain) => { void monitor.retry(retryUncertain); }} />;
}
