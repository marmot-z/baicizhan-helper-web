import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LearningAccessState } from '../services/learningAccess';

const view = vi.hoisted(() => ({ state: { access: null, checking: true, error: '' } as LearningAccessState }));
vi.mock('../hooks/useLearningAccess', () => ({ useLearningAccess: () => view.state }));
vi.mock('../stores/authStore', () => ({ useAuthStore: () => ({ checkAndGetUserInfo: vi.fn() }) }));
vi.mock('../stores/studyStore', () => ({ useStudyStore: () => ({
  currentBook: null, studyPlan: null, fetchStudyData: vi.fn(), homeState: { reviewingPoolCount: 0, todayReviewedWords: [] },
}) }));
vi.mock('../services/bookService', () => ({ bookService: { getBooks: vi.fn() } }));
import Dashboard from './Dashboard';

const markup = () => renderToStaticMarkup(<MemoryRouter><Dashboard /></MemoryRouter>);

describe('dashboard AI learning entry', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { innerWidth: 1200 });
    view.state = { access: null, checking: true, error: '' };
  });
  afterEach(() => vi.unstubAllGlobals());

  it('links eligible members to the Agent home', () => {
    view.state = { access: { allowed: true, expiresAt: '2099-01-01T00:00:00Z' }, checking: false, error: '' };
    const content = markup();
    expect(content).toContain('href="/page/learning-agent"');
    expect(content).toContain('AI 学习');
    expect(content).toContain('今日计划');
  });

  it.each([
    { access: null, checking: true, error: '' },
    { access: { allowed: false, expiresAt: null }, checking: false, error: '' },
    { access: { allowed: false, expiresAt: '2020-01-01T00:00:00Z' }, checking: false, error: '' },
    { access: null, checking: false, error: '助手代理暂时不可用' },
  ])('hides the entry without confirmed access: %j', (state) => {
    view.state = state;
    const content = markup();
    expect(content).not.toContain('href="/page/learning-agent"');
    expect(content).not.toContain('AI 学习');
    expect(content).toContain('今日计划');
    expect(content).toContain('单词本');
  });
});
