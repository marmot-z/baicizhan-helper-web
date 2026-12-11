import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  token: 'current-token' as string | null,
  isSwitchingAccount: false,
  logout: vi.fn(),
  listeners: new Set<(state: { token: string | null; isSwitchingAccount: boolean }) => void>(),
}));
const preference = vi.hoisted(() => ({ agentAutoSyncToBaicizhan: false }));
vi.mock('../stores/settingsStore', () => ({ useSettingsStore: { getState: () => preference } }));
vi.mock('../stores/authStore', () => ({ useAuthStore: {
  getState: () => auth,
  subscribe: (listener: typeof auth.listeners extends Set<infer T> ? T : never) => {
    auth.listeners.add(listener);
    return () => auth.listeners.delete(listener);
  },
} }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }));

import { learningAgentService } from './learningAgentService';
import { accountSession } from './accountSession';
import { ApiService } from './api';

const profile = { bookId: 77, bookRevision: 1, learningRoute: '基础优先', wordOrder: [3, 1, 2], bookIntroduction: '简介', book: null };
const frame = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
const sse = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
const readyWord = {
  topicId: 3,
  details: {
    version: 2, topicKey: { topic_id: 3, word_level_id: 99, tag_id: 1 }, topicId: 3, word: 'avoid',
    accentUs: '', accentUk: '', audioUs: '', audioUk: '', meanings: [], sentences: [], phrases: [], variants: [], optionTopicIds: [], options: [], unavailableOptionIds: [], optionsReady: true,
  },
  aiContent: {
    commonMeanings: [{ partOfSpeech: 'v.', chinese: '避免' }],
    collocations: [{ collocationId: 'u1', phrase: 'avoid doing', chinese: '接动名词', exampleEn: 'I avoid driving.', exampleCn: '我避免开车。' }],
    exercises: [{ collocationId: 'u1', chinese: '她避免开车。', referenceEn: 'She avoids driving.', hint: '主谓一致' }],
  },
};

const studySnapshot = {
  id: 'study-session', userId: 1, bookId: 77, revision: 2, status: 'learning', topicIds: [3], words: [readyWord], currentIndex: 0,
  stage: 'translation', collocationIndex: 1, spelling: '', translations: { u1: 'She skips coffee.' }, spellingHint: false,
  translationHints: [], spellingMask: '_vo_d', grades: [], grading: false, lastAnswer: null, listening: null, skips: [],
};

const summarySnapshot = {
  sessionId: 'study-session', bookId: 77, completedAt: '2026-11-30T14:00:00.000Z', totalWords: 1,
  newTopicIds: [3], reviewTopicIds: [], incompleteRecords: true,
  metrics: { spellingErrors: null, listeningErrors: null, translationErrors: null, skippedStages: 1 },
  words: [{
    topicId: 3, word: 'avoid', meanings: ['避免'], collocations: [], recorded: false,
    spelling: { attempts: null, errors: null, hintUsed: null, hintedCorrect: null, independentCorrect: null, skipped: true, skipReason: 'missing_resource' },
    listening: { attempts: null, errors: null, correct: null, skipped: false, skipReason: null },
    translationStats: { attempts: null, errors: null }, translations: [],
  }],
  evidence: [],
  assessment: { status: 'idle', score: null, evaluation: null, error: null },
  suggestions: { status: 'idle', spellingSuggestions: [], translationGroups: [], error: null },
};

const completedSummary = {
  ...summarySnapshot,
  assessment: { status: 'ready', score: 86, evaluation: '这轮学习表现稳定，继续保持。', error: null },
  suggestions: { status: 'ready', spellingSuggestions: [], translationGroups: [], error: null },
};

describe('learning agent service', () => {
  beforeEach(() => {
    accountSession.invalidate();
    accountSession.setSwitching(false);
    preference.agentAutoSyncToBaicizhan = false;
    auth.token = 'current-token'; auth.isSwitchingAccount = false; auth.listeners.clear(); auth.logout.mockReset();
    vi.stubGlobal('window', { location: { href: '/page/learning-agent' } });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('reads the shared route through the profile without requesting generation', async () => {
    const get = vi.spyOn(ApiService, 'get').mockResolvedValue({ code: 200, success: true, data: profile });
    const signal = new AbortController().signal;
    await expect(learningAgentService.getProfile(signal)).resolves.toEqual(profile);
    expect(get).toHaveBeenCalledWith('/agent/profile', { baseURL: '/', signal });
    expect(learningAgentService).not.toHaveProperty('planRoute');
  });

  it('reads and starts background progress import for the current book revision', async () => {
    const book = { bookId: 77, bookRevision: 2 };
    const idle = { ...book, status: 'idle', result: null, error: null };
    const syncing = { ...idle, status: 'syncing' };
    const get = vi.spyOn(ApiService, 'get').mockResolvedValue({ code: 200, success: true, data: idle });
    const post = vi.spyOn(ApiService, 'post').mockResolvedValue({ code: 200, success: true, data: syncing });
    const signal = new AbortController().signal;
    await expect(learningAgentService.getProgressImport(book, signal)).resolves.toEqual(idle);
    await expect(learningAgentService.startProgressImport(book, signal)).resolves.toEqual(syncing);
    expect(get).toHaveBeenCalledWith('/agent/profile/import-baicizhan-progress?bookId=77&bookRevision=2', { baseURL: '/', signal });
    expect(post).toHaveBeenCalledWith('/agent/profile/import-baicizhan-progress', book, { baseURL: '/', signal });
  });

  it('rejects malformed, another revision and stale-account progress import responses', async () => {
    const book = { bookId: 77, bookRevision: 2 };
    const job = { ...book, status: 'syncing', result: null, error: null };
    const get = vi.spyOn(ApiService, 'get').mockResolvedValue({ code: 200, success: true, data: { ...job, bookRevision: 1 } });
    const post = vi.spyOn(ApiService, 'post').mockResolvedValue({ code: 200, success: true, data: { ...job, status: 'idle' } });
    const signal = new AbortController().signal;
    await expect(learningAgentService.getProgressImport(book, signal)).rejects.toThrow('格式异常');
    await expect(learningAgentService.startProgressImport(book, signal)).rejects.toThrow('格式异常');
    post.mockResolvedValueOnce({ code: 200, success: true, data: { ...job, status: 'completed', result: null } });
    await expect(learningAgentService.startProgressImport(book, signal)).rejects.toThrow('格式异常');
    get.mockImplementationOnce(async () => {
      accountSession.invalidate();
      return { code: 200, success: true, data: job };
    });
    await expect(learningAgentService.getProgressImport(book, signal)).rejects.toThrow('账号会话');
  });

  it('reads membership access independently of the study profile', async () => {
    const access = { allowed: false, expiresAt: null };
    const get = vi.spyOn(ApiService, 'get').mockResolvedValue({ code: 200, success: true, data: access });
    const signal = new AbortController().signal;
    await expect(learningAgentService.getAccess(signal)).resolves.toEqual(access);
    expect(get).toHaveBeenCalledWith('/agent/access', { baseURL: '/', signal });
  });

  it('loads and starts sync for the requested summary with explicit uncertain retry consent', async () => {
    const sync = {
      sessionId: 'study/session', status: 'uncertain', totalWords: 1, autoSyncRequested: false,
      lastAttemptAt: null, syncedAt: null, error: null, errorCode: null, retryable: false,
    };
    const get = vi.spyOn(ApiService, 'get').mockResolvedValue({ code: 200, success: true, data: sync });
    const post = vi.spyOn(ApiService, 'post').mockResolvedValue({ code: 200, success: true, data: sync });
    const signal = new AbortController().signal;
    await expect(learningAgentService.getStudySync(sync.sessionId, signal)).resolves.toEqual(sync);
    await expect(learningAgentService.startStudySync(sync.sessionId, signal)).resolves.toEqual(sync);
    await learningAgentService.startStudySync(sync.sessionId, signal, true);
    expect(get).toHaveBeenCalledWith('/agent/profile/study-summaries/study%2Fsession/sync', { baseURL: '/', signal });
    expect(post).toHaveBeenNthCalledWith(1, '/agent/profile/study-summaries/study%2Fsession/sync', { retryUncertain: false, trigger: 'manual' }, { baseURL: '/', signal });
    expect(post).toHaveBeenNthCalledWith(2, '/agent/profile/study-summaries/study%2Fsession/sync', { retryUncertain: true, trigger: 'manual' }, { baseURL: '/', signal });
  });

  it('rejects malformed or another session sync status and old-account results', async () => {
    const sync = {
      sessionId: 'other-session', status: 'pending', totalWords: 1, autoSyncRequested: false,
      lastAttemptAt: null, syncedAt: null, error: null, errorCode: null, retryable: true,
    };
    const get = vi.spyOn(ApiService, 'get').mockResolvedValue({ code: 200, success: true, data: sync });
    vi.spyOn(ApiService, 'post').mockResolvedValue({ code: 200, success: true, data: { ...sync, status: 'unknown' } });
    const signal = new AbortController().signal;
    await expect(learningAgentService.getStudySync('study-session', signal)).rejects.toThrow('学习同步状态格式异常');
    await expect(learningAgentService.startStudySync('other-session', signal)).rejects.toThrow('学习同步状态格式异常');
    get.mockImplementationOnce(async () => {
      accountSession.invalidate();
      return { code: 200, success: true, data: sync };
    });
    await expect(learningAgentService.getStudySync('other-session', signal)).rejects.toThrow('账号会话');
  });

  it.each([{ allowed: true, expiresAt: null }, { allowed: 'true', expiresAt: null }, { allowed: true, expiresAt: 'invalid' }])(
    'fails closed for invalid membership response %j', async (data) => {
      vi.spyOn(ApiService, 'get').mockResolvedValue({ code: 200, success: true, data });
      await expect(learningAgentService.getAccess(new AbortController().signal)).rejects.toThrow('会员权限响应无效');
    },
  );

  it.each([400, 403, 409, 429, 500, 502, 503, 504])('preserves login for preparation failure %i', async (code) => {
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('error', { code, message: '请重试' }))));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toMatchObject({ code });
    expect(auth.logout).not.toHaveBeenCalled();
    expect(window.location.href).toBe('/page/learning-agent');
  });

  it.each(['http', 'stream'])('handles a confirmed 401 from %s', async (source) => {
    vi.stubGlobal('fetch', vi.fn(async () => source === 'http'
      ? new Response(JSON.stringify({ message: '请重新登录' }), { status: 401 })
      : sse(frame('error', { code: 401, message: '请重新登录' }))));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toMatchObject({ code: 401 });
    expect(auth.logout).toHaveBeenCalledOnce();
    expect(window.location.href).toBe('/page/login');
  });

  it('rejects premature disconnects and malformed preparation results', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('progress', { stage: 'generating', completed: 0, total: 1 }))));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toThrow('连接已中断');
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { topicIds: [3] }))));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toThrow('准备结果格式异常');
  });

  it('cancels a waiting stream when account switching starts and releases request tracking', async () => {
    let cancelled = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'Content-Type': 'text/event-stream' } })));
    const result = learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined);
    const assertion = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    auth.isSwitchingAccount = true;
    for (const listener of auth.listeners) listener(auth);
    await assertion;
    await accountSession.waitForRequests();
    expect(cancelled).toBe(true);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('discards an old request before it can log out a new account', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      auth.token = 'new-token'; accountSession.invalidate();
      return new Response('{}', { status: 401 });
    }));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toThrow('账号会话');
    expect(auth.logout).not.toHaveBeenCalled();
    expect(auth.token).toBe('new-token');
  });

  it('never sends a request for an already cancelled effect', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    controller.abort();
    await expect(learningAgentService.prepareWords(profile, controller.signal, () => undefined)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('persists both plan quantities through the account-aware API', async () => {
    const saved = { ...profile, dailyNew: 12, dailyReview: 0 };
    const put = vi.spyOn(ApiService, 'put').mockResolvedValue({ code: 200, success: true, data: saved });
    await expect(learningAgentService.savePlan({ dailyNew: 12, dailyReview: 0 })).resolves.toEqual(saved);
    expect(put).toHaveBeenCalledWith('/agent/profile/plan', { dailyNew: 12, dailyReview: 0 }, { baseURL: '/' });
  });

  it('prepares the server selection with per-word progress and a validated partial summary', async () => {
    const result = { sessionId: 'fixture-session', topicIds: [3, 1], succeeded: 1, failed: 1, complete: false, readyToStudy: true };
    const fetch = vi.fn(async () => sse(
      frame('selected', { type: 'selected', topicIds: [3, 1] }) +
      frame('word_ready', { type: 'word_ready', word: readyWord }) +
      frame('word_error', { type: 'word_error', topicId: 1, message: '请重试' }) +
      frame('done', { type: 'done', ...result }),
    ));
    vi.stubGlobal('fetch', fetch);
    const updates: unknown[] = [];
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, (event) => updates.push(event))).resolves.toEqual(result);
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/agent/profile/prepare-words');
    expect(JSON.parse(String(init.body))).toEqual({ bookId: 77, bookRevision: 1 });
    expect(init.headers).toMatchObject({ access_token: 'current-token' });
    expect(updates).toHaveLength(3);
  });

  it('starts studying after the first word without counting unrequested words as failures', async () => {
    const result = { sessionId: 'fixture-session', topicIds: [3, 1, 2], succeeded: 1, failed: 0, complete: false, readyToStudy: true };
    vi.stubGlobal('fetch', vi.fn(async () => sse(
      frame('selected', { topicIds: result.topicIds }) +
      frame('word_ready', { word: readyWord }) +
      frame('done', result),
    )));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).resolves.toEqual(result);
  });

  it('accepts an empty route without claiming that a study word is ready', async () => {
    const result = { sessionId: null, topicIds: [], succeeded: 0, failed: 0, complete: true, readyToStudy: false };
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('selected', { topicIds: [] }) + frame('done', result))));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).resolves.toEqual(result);
  });

  it('rejects preparation summaries with unreported failures, missing readiness or non-prefix words', async () => {
    const result = { sessionId: 'fixture-session', topicIds: [1, 3], succeeded: 1, failed: 0, complete: false, readyToStudy: true };
    for (const [topicIds, ending] of [
      [[3, 1], { ...result, topicIds: [3, 1], failed: 1 }],
      [[3, 1], { ...result, topicIds: [3, 1], readyToStudy: undefined }],
      [[1, 3], result],
    ] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => sse(
        frame('selected', { topicIds }) + frame('word_ready', { word: readyWord }) + frame('done', ending),
      )));
      await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toThrow('准备结果格式异常');
    }
  });

  it('loads one authenticated session word and validates terminal identity', async () => {
    const command = { sessionId: 'study-session', bookRevision: 1, topicId: 3 };
    const fetch = vi.fn(async () => sse(
      frame('progress', { type: 'progress', stage: 'generating', completed: 0, total: 1 }) +
      frame('word_ready', { word: readyWord }) + frame('done', { sessionId: command.sessionId, word: readyWord }),
    ));
    vi.stubGlobal('fetch', fetch);
    const updates = vi.fn();
    await expect(learningAgentService.prepareWord(command, new AbortController().signal, updates)).resolves.toEqual(readyWord);
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/agent/profile/study-session/prepare-word');
    expect(JSON.parse(String(init.body))).toEqual(command);
    expect(init.headers).toMatchObject({ access_token: 'current-token' });
    expect(updates.mock.calls.map(([event]) => event.type)).toEqual(['progress', 'word_ready']);
  });

  it('requires a terminal word result for the requested session and topic', async () => {
    const command = { sessionId: 'study-session', bookRevision: 1, topicId: 3 };
    for (const body of [
      frame('word_ready', { word: readyWord }),
      frame('done', { sessionId: 'another-session', word: readyWord }),
      frame('done', { sessionId: command.sessionId, word: { ...readyWord, topicId: 1 } }),
      frame('word_ready', { word: { ...readyWord, topicId: 1 } }),
      frame('progress', { stage: 'generating', completed: 2, total: 1 }),
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => sse(body)));
      await expect(learningAgentService.prepareWord(command, new AbortController().signal)).rejects.toThrow();
    }
  });

  it('keeps login for per-word resource failures and handles a confirmed current-account 401', async () => {
    const command = { sessionId: 'study-session', bookRevision: 1, topicId: 3 };
    for (const code of [403, 409, 429, 502, 503]) {
      vi.stubGlobal('fetch', vi.fn(async () => sse(frame('error', { code, message: '请重试当前单词' }))));
      await expect(learningAgentService.prepareWord(command, new AbortController().signal)).rejects.toMatchObject({ code });
    }
    expect(auth.logout).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('error', { code: 401, message: '请重新登录' }))));
    await expect(learningAgentService.prepareWord(command, new AbortController().signal)).rejects.toMatchObject({ code: 401 });
    expect(auth.logout).toHaveBeenCalledOnce();
  });

  it('cancels a single-word preload when the account changes and never logs out the new account', async () => {
    const command = { sessionId: 'study-session', bookRevision: 1, topicId: 3 };
    let cancelled = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'Content-Type': 'text/event-stream' } })));
    const running = learningAgentService.prepareWord(command, new AbortController().signal);
    const assertion = expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    auth.token = 'another-account';
    accountSession.invalidate();
    for (const listener of auth.listeners) listener(auth);
    await assertion;
    await accountSession.waitForRequests();
    expect(cancelled).toBe(true);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('does not accept completion when disconnected or the summary contradicts received words', async () => {
    for (const ending of ['', frame('done', { topicIds: [3], succeeded: 1, failed: 0, complete: true })]) {
      vi.stubGlobal('fetch', vi.fn(async () => sse(frame('selected', { topicIds: [3] }) + ending)));
      await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toThrow();
    }
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('retains login for preparation business failures and logs out only for current-session 401', async () => {
    for (const code of [403, 502, 503]) {
      vi.stubGlobal('fetch', vi.fn(async () => sse(frame('error', { code, message: '稍后重试' }))));
      await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toMatchObject({ code });
    }
    expect(auth.logout).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('error', { code: 401, message: '请重新登录' }))));
    await expect(learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined)).rejects.toMatchObject({ code: 401 });
    expect(auth.logout).toHaveBeenCalledOnce();
  });

  it('aborts preparation on account change and releases the tracked stream', async () => {
    let cancelled = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'Content-Type': 'text/event-stream' } })));
    const running = learningAgentService.prepareWords(profile, new AbortController().signal, () => undefined);
    const assertion = expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    auth.token = 'another-account';
    accountSession.invalidate();
    for (const listener of auth.listeners) listener(auth);
    await assertion;
    await accountSession.waitForRequests();
    expect(cancelled).toBe(true);
    expect(auth.logout).not.toHaveBeenCalled();
  });
  it('sends all translation answers through the account-aware grading stream and validates feedback identity', async () => {
    const command = { sessionId: 'study-session', actionId: 'grade-1', expectedRevision: 2, bookRevision: 1, answers: { u1: 'She skips coffee.' } };
    const feedback = { ...studySnapshot, revision: 4, stage: 'feedback', grades: [{ collocationId: 'u1', grade: 'perfect', feedback: '表达自然', suggestedEn: 'She skips coffee.' }] };
    const fetch = vi.fn(async () => sse(frame('progress', { session: { ...studySnapshot, grading: true, revision: 3 } }) + frame('done', { session: feedback })));
    vi.stubGlobal('fetch', fetch);
    const progress = vi.fn();
    await expect(learningAgentService.gradeTranslation(command, new AbortController().signal, progress)).resolves.toEqual(feedback);
    expect(progress).toHaveBeenCalledOnce();
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/agent/profile/study-session/grade-translation');
    expect(JSON.parse(String(init.body))).toEqual(command);
    expect(init.headers).toMatchObject({ access_token: 'current-token' });
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { session: { ...feedback, id: 'other-session' } }))));
    await expect(learningAgentService.gradeTranslation(command, new AbortController().signal, progress)).rejects.toThrow('批改结果格式异常');
  });

  it('validates restored session snapshots and action responses', async () => {
    vi.spyOn(ApiService, 'get').mockResolvedValueOnce({ code: 200, success: true, data: { bookRevision: 1, session: studySnapshot } });
    await expect(learningAgentService.getStudySession(new AbortController().signal)).resolves.toMatchObject({ session: studySnapshot });
    vi.spyOn(ApiService, 'post').mockResolvedValueOnce({ code: 200, success: true, data: { ...studySnapshot, id: 'another-session' } });
    await expect(learningAgentService.studyAction({ sessionId: 'study-session', actionId: 'action-1', expectedRevision: 2, bookRevision: 1, type: 'next' }, new AbortController().signal)).rejects.toThrow('进度格式异常');
  });

  it('reads the current browser preference for every attempt without changing the action identity', async () => {
    const post = vi.spyOn(ApiService, 'post').mockResolvedValue({ code: 200, success: true, data: studySnapshot });
    const command = { sessionId: 'study-session', actionId: 'action-1', expectedRevision: 2, bookRevision: 1, type: 'next' as const };
    const signal = new AbortController().signal;
    await learningAgentService.studyAction(command, signal);
    expect(post).toHaveBeenLastCalledWith('/agent/profile/study-session/actions', { ...command, autoSyncToBaicizhan: false }, { baseURL: '/', signal });
    preference.agentAutoSyncToBaicizhan = true;
    await learningAgentService.studyAction(command, signal);
    expect(post).toHaveBeenLastCalledWith('/agent/profile/study-session/actions', { ...command, autoSyncToBaicizhan: true }, { baseURL: '/', signal });
    preference.agentAutoSyncToBaicizhan = false;
    await learningAgentService.studyAction(command, signal);
    expect(post).toHaveBeenLastCalledWith('/agent/profile/study-session/actions', { ...command, autoSyncToBaicizhan: false }, { baseURL: '/', signal });
  });

  it('loads saved summaries by session identity and uses encoded cursor pagination for the selected book', async () => {
    const get = vi.spyOn(ApiService, 'get').mockResolvedValueOnce({ code: 200, success: true, data: summarySnapshot });
    const signal = new AbortController().signal;
    await expect(learningAgentService.getStudySummary('study-session', signal)).resolves.toEqual(summarySnapshot);
    expect(get).toHaveBeenLastCalledWith('/agent/profile/study-summaries/study-session', { baseURL: '/', signal });
    get.mockResolvedValueOnce({ code: 200, success: true, data: { ...summarySnapshot, sessionId: 'other' } });
    await expect(learningAgentService.getStudySummary('study-session', signal)).rejects.toThrow('小结格式异常');
    const historyItem = { sessionId: 'study-session', bookId: 77, completedAt: summarySnapshot.completedAt, totalWords: 1,
      assessmentStatus: 'idle', suggestionsStatus: 'idle', score: null, evaluation: null };
    get.mockResolvedValueOnce({ code: 200, success: true, data: { items: [historyItem], nextCursor: null } });
    await expect(learningAgentService.getStudySummaryHistory(77, 'opaque+/=', signal)).resolves.toMatchObject({ items: [historyItem] });
    expect(get).toHaveBeenLastCalledWith('/agent/profile/study-summaries?bookId=77&cursor=opaque%2B%2F%3D', { baseURL: '/', signal });
    get.mockResolvedValueOnce({ code: 200, success: true, data: { items: [{ ...historyItem, bookId: 88 }], nextCursor: null } });
    await expect(learningAgentService.getStudySummaryHistory(77, null, signal)).rejects.toThrow('列表格式异常');
    get.mockResolvedValueOnce({ code: 200, success: true, data: { items: [historyItem], nextCursor: 'same-cursor' } });
    await expect(learningAgentService.getStudySummaryHistory(77, 'same-cursor', signal)).rejects.toThrow('列表格式异常');
  });

  it.each(['assessment', 'suggestions'] as const)('keeps reading until both parts settle when %s finishes first', async (first) => {
    const pending = {
      ...summarySnapshot,
      assessment: { ...summarySnapshot.assessment, status: 'generating' },
      suggestions: { ...summarySnapshot.suggestions, status: 'generating' },
    };
    const partial = { ...pending, [first]: completedSummary[first] };
    const fetch = vi.fn(async () => sse(
      frame('progress', { summary: pending }) + frame('progress', { summary: partial }) + frame('done', { summary: completedSummary }),
    ));
    vi.stubGlobal('fetch', fetch);
    const progress = vi.fn();
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, progress)).resolves.toEqual(completedSummary);
    expect(progress).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenLastCalledWith(partial);
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/agent/profile/study-summaries/study-session/generate');
    expect(init.headers).toMatchObject({ access_token: 'current-token' });
    expect(JSON.parse(String(init.body))).toEqual({});
  });

  it('returns partial success without discarding the saved score and evaluation', async () => {
    const partial = { ...completedSummary, suggestions: { ...summarySnapshot.suggestions, status: 'failed', error: '建议生成失败' } };
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { summary: partial }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined)).resolves.toEqual(partial);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('retries a specified part and permits the untouched part to remain idle', async () => {
    const result = { ...summarySnapshot, suggestions: completedSummary.suggestions };
    const fetch = vi.fn(async () => sse(frame('done', { summary: result })));
    vi.stubGlobal('fetch', fetch);
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined, 'suggestions'))
      .resolves.toEqual(result);
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ part: 'suggestions' });
  });

  it('accepts settled failures and a no-target response, and rejects wrong identity or a truncated stream', async () => {
    const failed = {
      ...summarySnapshot,
      assessment: { ...summarySnapshot.assessment, status: 'failed', error: '评价失败' },
      suggestions: { ...summarySnapshot.suggestions, status: 'failed', error: '建议失败' },
    };
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { summary: failed }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined)).resolves.toEqual(failed);
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { summary: summarySnapshot }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined)).resolves.toEqual(summarySnapshot);
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { summary: { ...completedSummary, sessionId: 'other-session' } }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined)).rejects.toThrow('小结格式异常');
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('progress', { summary: completedSummary }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined)).rejects.toThrow('连接已中断');
  });

  it.each(['assessment', 'suggestions'] as const)('rejects completion while %s is still generating', async (part) => {
    const summary = { ...completedSummary, [part]: { ...summarySnapshot[part], status: 'generating' } };
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { summary }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined))
      .rejects.toThrow('尚未生成完成');
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('rejects a started part that regresses to idle before completion', async () => {
    const progress = { ...summarySnapshot, assessment: { ...summarySnapshot.assessment, status: 'generating' } };
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('progress', { summary: progress }) + frame('done', { summary: summarySnapshot }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined))
      .rejects.toThrow('尚未生成完成');
  });

  it('rejects a targeted retry that never started', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('done', { summary: summarySnapshot }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined, 'assessment'))
      .rejects.toThrow('尚未生成完成');
  });

  it('preserves login on summary failures, requires confirmed 401 to log out, and cancels on account change', async () => {
    for (const code of [403, 409, 429, 502]) {
      vi.stubGlobal('fetch', vi.fn(async () => sse(frame('error', { code, message: '稍后重试' }))));
      await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined)).rejects.toMatchObject({ code });
    }
    expect(auth.logout).not.toHaveBeenCalled();
    let cancelled = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'Content-Type': 'text/event-stream' } })));
    const running = learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined);
    const assertion = expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    auth.token = 'new-account';
    accountSession.invalidate();
    for (const listener of auth.listeners) listener(auth);
    await assertion;
    await accountSession.waitForRequests();
    expect(cancelled).toBe(true);
    expect(auth.logout).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => sse(frame('error', { code: 401, message: '重新登录' }))));
    await expect(learningAgentService.generateStudySummary('study-session', new AbortController().signal, () => undefined)).rejects.toMatchObject({ code: 401 });
    expect(auth.logout).toHaveBeenCalledOnce();
  });

});
