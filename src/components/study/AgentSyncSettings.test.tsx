import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ProgressImportState } from '../../services/learningAgentProgressImport';
import AgentSyncSettings from './AgentSyncSettings';

const empty: ProgressImportState = { job: null, checking: false, busy: false, error: '', coolingDown: false, feedback: null };
const markup = (patch: Partial<ProgressImportState> = {}, active = false, autoSync = false) => renderToStaticMarkup(
  <AgentSyncSettings importState={{ ...empty, ...patch }} importDisabled={false} hasActiveSession={active}
    autoSync={autoSync} onImport={vi.fn()} onAutoSyncChange={vi.fn()} />,
);

describe('single-row Agent synchronization settings', () => {
  it('offers clearly named import and automatic upload controls with one synchronization label', () => {
    const content = markup();
    expect(content).toContain('>同步</span>');
    expect(content).toContain('aria-label="从百词斩同步学习进度"');
    expect(content).toContain('aria-label="学完后自动同步到百词斩"');
    expect(content).toContain('role="switch"');
    expect(content).toContain('aria-checked="false"');
    expect(content).toContain('role="tooltip"');
    expect(content).not.toContain('aria-expanded');
  });

  it('reports only success and does not render imported counts or expandable details', () => {
    const content = markup({ job: { bookId: 77, bookRevision: 1, status: 'completed', error: null,
      result: { importedCount: 12000, existingCount: 3272, killedCount: 1314, skippedCount: 200 } }, feedback: { status: 'completed', error: '' } });
    expect(content).toContain('>成功</span>');
    expect(content).toContain('role="status"');
    expect(content).not.toContain('12000');
    expect(content).not.toContain('<dl');
    expect(content).not.toContain('查看详情');
  });

  it('announces background synchronization and disables repeated imports without showing progress', () => {
    const content = markup({ job: { bookId: 77, bookRevision: 1, status: 'syncing', result: null, error: null }, feedback: { status: 'syncing', error: '' } });
    expect(content).toContain('>同步中</span>');
    expect(content).toContain('aria-busy="true"');
    expect(content).toContain('disabled=""');
    expect(content).not.toContain('<progress');
  });

  it('keeps a confirmed import successful when only the profile refresh fails', () => {
    const content = markup({ job: { bookId: 77, bookRevision: 1, status: 'completed', error: null,
      result: { importedCount: 2, existingCount: 0, killedCount: 0, skippedCount: 0 } },
      error: '百词斩进度已同步，学习档案刷新失败，请刷新页面。',
      feedback: { status: 'completed', error: '百词斩进度已同步，学习档案刷新失败，请刷新页面。' } });
    expect(content).toContain('>成功</span>');
    expect(content).not.toContain('>失败</span>');
    expect(content).toContain('学习档案刷新失败');
  });

  it('keeps failures accessible and provides the correct retry action', () => {
    const content = markup({ job: { bookId: 77, bookRevision: 1, status: 'failed', result: null, error: '单词资料缺失' },
      feedback: { status: 'failed', error: '单词资料缺失' } });
    expect(content).toContain('role="alert"');
    expect(content).toContain('单词资料缺失');
    expect(content).toContain('aria-label="重试从百词斩同步学习进度"');
    expect(content).not.toContain('disabled=""');
    const uncertain = markup({ job: { bookId: 77, bookRevision: 1, status: 'syncing', result: null, error: null }, error: '查询失败',
      feedback: { status: 'failed', error: '查询失败' } });
    expect(uncertain).toContain('aria-label="重试查询同步状态"');
    expect(uncertain).not.toContain('disabled=""');
  });

  it('hides expired feedback while keeping the import button available', () => {
    const content = markup({ job: { bookId: 77, bookRevision: 1, status: 'completed', error: null,
      result: { importedCount: 2, existingCount: 0, killedCount: 0, skippedCount: 0 } } });
    expect(content).not.toContain('>成功</span>');
    expect(content).not.toContain('disabled=""');
    expect(markup({ coolingDown: true })).toContain('disabled=""');
    expect(markup({ coolingDown: true })).toContain('操作太频繁');
  });

  it('exposes the disabled reason to focus and preserves the controlled automatic upload preference', () => {
    const content = markup({}, true, true);
    expect(content).toContain('请先完成当前学习批次');
    expect(content).toContain('tabindex="0"');
    expect(content).toContain('disabled=""');
    expect(content).toContain('aria-checked="true"');
  });
});
