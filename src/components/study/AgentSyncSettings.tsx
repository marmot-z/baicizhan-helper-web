import { useId, useState } from 'react';
import { faCheck, faCloudArrowDown, faCloudArrowUp, faRotateRight, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { ProgressImportState } from '../../services/learningAgentProgressImport';
import styles from './AgentSyncSettings.module.css';

export default function AgentSyncSettings({ importState, importDisabled, hasActiveSession, onImport, autoSync, onAutoSyncChange }: {
  importState: ProgressImportState;
  importDisabled: boolean;
  hasActiveSession: boolean;
  onImport: () => void;
  autoSync: boolean;
  onAutoSyncChange: (enabled: boolean) => void;
}) {
  const id = useId();
  const [hint, setHint] = useState<'import' | 'auto' | 'status' | null>(null);
  const syncing = importState.job?.status === 'syncing';
  const feedback = importState.feedback;
  const error = feedback?.error ?? '';
  const requestError = importState.error || importState.job?.error;
  const failed = feedback?.status === 'failed';
  const disabled = importDisabled || hasActiveSession || importState.checking || importState.busy || importState.coolingDown || (syncing && !requestError);
  const status = feedback?.status === 'checking' ? '查询中' : failed ? '失败' : feedback?.status === 'syncing' ? '同步中' : feedback?.status === 'completed' ? '成功' : '';
  const importLabel = syncing && requestError ? '重试查询同步状态' : requestError ? '重试从百词斩同步学习进度' : '从百词斩同步学习进度';
  const importHelp = hasActiveSession ? '请先完成当前学习批次，再同步百词斩进度。'
    : importState.coolingDown ? '操作太频繁，请稍后再试。' : importLabel;
  const autoHelp = `学习记录自动同步到百词斩：${autoSync ? '已开启' : '已关闭'}`;
  const statusHelp = error ? `同步提示：${error}` : '百词斩学习进度同步成功。';
  const description = hint === 'import' ? importHelp : hint === 'auto' ? autoHelp : hint === 'status' && feedback ? statusHelp : '';

  return (
    <div className={styles.setting} role="group" aria-labelledby={`${id}-title`}
      onMouseLeave={() => setHint(null)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setHint(null); }}
      onKeyDown={(event) => { if (event.key === 'Escape') setHint(null); }}>
      <span id={`${id}-title`} className={styles.title}>同步</span>
      <span className={`${styles.status} ${failed ? styles.failure : ''}`} role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'}
        tabIndex={error ? 0 : undefined} onMouseEnter={() => setHint(status === '成功' || error ? 'status' : null)}
        onFocus={() => setHint('status')} aria-describedby={hint === 'status' ? `${id}-hint` : undefined}>
        {status === '成功' && <FontAwesomeIcon icon={faCheck} aria-hidden="true" />}
        {failed && <FontAwesomeIcon icon={faTriangleExclamation} aria-hidden="true" />}
        <span>{status}</span>
        {error && <span className={styles.srOnly}>：{error}</span>}
      </span>
      <span className={styles.controls}>
        <span className={styles.importControl} tabIndex={disabled ? 0 : undefined}
          aria-label={disabled ? importHelp : undefined} onMouseEnter={() => setHint('import')} onFocus={() => setHint('import')}>
          <button type="button" className={styles.iconButton} disabled={disabled} onClick={onImport}
            aria-label={importLabel} aria-busy={syncing || importState.busy}
            aria-describedby={hint === 'import' ? `${id}-hint` : undefined}>
            <FontAwesomeIcon icon={error ? faRotateRight : faCloudArrowDown} aria-hidden="true" />
          </button>
        </span>
        <button type="button" role="switch" className={styles.autoControl} aria-checked={autoSync}
          aria-label="学完后自动同步到百词斩" aria-describedby={hint === 'auto' ? `${id}-hint` : undefined}
          onMouseEnter={() => setHint('auto')} onFocus={() => setHint('auto')}
          onClick={() => onAutoSyncChange(!autoSync)}>
          <FontAwesomeIcon icon={faCloudArrowUp} aria-hidden="true" />
          <span className={styles.switchTrack} aria-hidden="true"><span className={styles.switchThumb} /></span>
        </button>
      </span>
      <span id={`${id}-hint`} role="tooltip" className={styles.tooltip} hidden={!description}>{description}</span>
    </div>
  );
}
