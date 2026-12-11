import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AgentStudySyncStatusContent } from './AgentStudySyncStatus';
import type { AgentStudySync, AgentStudySyncState } from '../../services/learningAgentSync';

const state = (status: AgentStudySync['status'], patch: Partial<AgentStudySyncState> = {}): AgentStudySyncState => ({
  sync: { sessionId: 'session-1', status, totalWords: 4, autoSyncRequested: true, lastAttemptAt: null, syncedAt: null, error: null, errorCode: null, retryable: status !== 'uncertain' },
  checking: false, busy: false, error: '', permissionBlocked: false, online: true, autoSyncEnabled: true, ...patch,
});
const markup = (value: AgentStudySyncState) => renderToStaticMarkup(<AgentStudySyncStatusContent state={value} onRetry={vi.fn()} />);

describe('Agent completion sync status', () => {
  it('offers manual sync when disabled or when the batch was completed without automatic sync', () => {
    const disabled = markup(state('pending', { autoSyncEnabled: false }));
    expect(disabled).toContain('自动同步已关闭');
    expect(disabled).toContain('尚未同步百词斩');
    expect(disabled).toContain('aria-label="同步本批学习记录到百词斩"');
    const old = state('pending');
    old.sync!.autoSyncRequested = false;
    expect(markup(old)).toContain('本批学习未启用自动同步，可手动同步百词斩');
    expect(markup(old)).toContain('>同步</button>');
  });
  it('omits historical sync and excludes the status from PDF export', () => {
    expect(markup(state('not_applicable'))).toBe('');
    const html = markup(state('synced'));
    expect(html).toContain('已同步百词斩');
    expect(html).toContain('data-icon="check"');
    expect(html).not.toContain('4 词');
    expect(html).toContain('data-pdf-ignore');
    expect(html).not.toContain('<button');
  });

  it.each([
    ['pending', '等待同步百词斩'],
    ['syncing', '正在同步…'],
  ] as const)('shows %s without an unnecessary manual sync button', (status, text) => {
    const html = markup(state(status));
    expect(html).toContain(text);
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain('<button');
  });

  it('uses a native confirmation dialog that explains duplicate accumulation before uncertain retries', () => {
    const html = markup(state('uncertain'));
    expect(html).toContain('同步待确认');
    expect(html).toContain('>查看</button>');
    expect(html).toContain('<dialog');
    expect(html).toContain('重新同步可能重复累计学习次数、错误次数和学习时长');
    expect(html).toContain('仍要重新同步');
    expect(html).toContain('取消');
  });

  it('disables retry while offline and describes permission recovery accurately', () => {
    const html = markup(state('failed', { online: false, permissionBlocked: true, error: '权限已失效' }));
    expect(html).toContain('>重试</button>');
    expect(html).toContain('disabled=""');
    expect(html).toContain('请在登录或会员权限恢复后重试');
    expect(html).not.toContain('联网后将自动同步');
  });

  it('allows viewing an uncertain result offline but keeps its resend action disabled', () => {
    const html = markup(state('uncertain', { online: false }));
    const view = html.match(/<button[^>]*aria-label="查看百词斩同步待确认说明"[^>]*>/)?.[0];
    expect(view).toBeDefined();
    expect(view).not.toContain('disabled');
    expect(html).toContain('disabled="">仍要重新同步');
    expect(html).toContain('当前离线，请联网后再重试同步');
  });

  it('keeps a non-retryable failure visible without offering a retry', () => {
    const value = state('failed');
    value.sync!.retryable = false;
    value.sync!.error = '学习记录不完整';
    const html = markup(value);
    expect(html).toContain('同步失败');
    expect(html).toContain('学习记录不完整');
    expect(html).not.toContain('<button');
  });
});
