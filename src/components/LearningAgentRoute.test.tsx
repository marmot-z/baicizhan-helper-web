import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LearningAccessState } from '../services/learningAccess';

const view = vi.hoisted(() => ({ state: { access: null, checking: true, error: '' } as LearningAccessState }));
vi.mock('../hooks/useLearningAccess', () => ({ useLearningAccess: () => ({ ...view.state, refresh: vi.fn() }) }));
import LearningAgentRoute from './LearningAgentRoute';

function markup() {
  return renderToStaticMarkup(<MemoryRouter><LearningAgentRoute><p>学习内容已挂载</p></LearningAgentRoute></MemoryRouter>);
}

describe('Agent membership route', () => {
  beforeEach(() => { view.state = { access: null, checking: true, error: '' }; });
  it('keeps study content unmounted until membership is confirmed', () => {
    expect(markup()).toContain('正在校验会员权限');
    expect(markup()).not.toContain('学习内容已挂载');
    view.state = { access: { allowed: true, expiresAt: '2099-01-01T00:00:00Z' }, checking: false, error: '' };
    expect(markup()).toContain('学习内容已挂载');
  });
  it('shows membership and historical summary links at the same route when access is denied', () => {
    view.state = { access: { allowed: false, expiresAt: null }, checking: false, error: '' };
    const content = markup();
    expect(content).not.toContain('学习内容已挂载');
    expect(content).toContain('href="/page/vip-center"');
    expect(content).toContain('href="/page/learning-agent/summaries"');
    expect(content).toContain('半年度');
  });
  it('shows transient errors with retry instead of classifying them as membership denial', () => {
    view.state = { access: null, checking: false, error: '助手代理暂时不可用' };
    expect(markup()).toContain('助手代理暂时不可用');
    expect(markup()).toContain('重新校验');
    expect(markup()).not.toContain('Agent 学习需要有效的');
  });
});
