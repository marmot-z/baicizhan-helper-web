import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./learningAgentService', () => ({ learningAgentService: {} }));
vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {
    code: number;
    constructor(code: number, message: string) {
      super(message);
      this.code = code;
    }
  },
}));
import { ApiError } from './api';
import { LearningStudyController } from './learningStudyController';
import { draftKey, isStudySession, restoreStudyDraft } from './learningStudy';
import type { LearningStudySession, StudyCommand } from './learningStudy';
import type { LearningWordPreparationCommand, PreparedLearningWord } from './learningPreparation';
import { translationExercises } from './learningPreparation';
import { studyTimeKey } from './learningStudyTimer';

function session(): LearningStudySession {
  return {
    id: 'test-session',
    userId: 1,
    bookId: 77,
    revision: 3,
    status: 'learning',
    topicIds: [11],
    words: [
      {
        topicId: 11,
        details: {
          version: 2,
          topicId: 11,
          topicKey: { topic_id: 11, word_level_id: 77, tag_id: 1 },
          word: 'avoid',
          accentUs: '',
          accentUk: '',
          audioUs: '/word.wav',
          audioUk: '',
          meanings: [],
          sentences: [],
          phrases: [],
          variants: [],
          optionTopicIds: [],
          options: [],
          unavailableOptionIds: [],
          optionsReady: true,
        },
        aiContent: {
          commonMeanings: [{ partOfSpeech: 'v.', chinese: '避免' }],
          collocations: [
            { collocationId: 'u1', phrase: 'avoid doing', chinese: '接动名词', exampleEn: 'I avoid driving.', exampleCn: '我避免开车。' },
          ],
          exercises: [{ collocationId: 'u1', chinese: '她避免喝咖啡。', referenceEn: 'She avoids drinking coffee.', hint: '接动名词' }],
        },
      },
    ],
    currentIndex: 0,
    stage: 'spelling',
    collocationIndex: 1,
    spelling: '',
    translations: { u1: '' },
    spellingHint: false,
    translationHints: [],
    spellingMask: '_vo_d',
    grades: [],
    grading: false,
    lastAnswer: null,
    listening: null,
    skips: [],
  };
}

function fixture(initial = session()) {
  let remote = structuredClone(initial);
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const api = {
    studyAction: vi.fn(async (command: StudyCommand) => {
      remote = { ...remote, revision: remote.revision + 1 };
      if (command.type === 'save_draft') remote = { ...remote, spelling: command.spelling, translations: command.translations };
      if (command.type === 'hint') remote.spellingHint = true;
      return structuredClone(remote);
    }),
    getStudySession: vi.fn(async () => ({ bookRevision: 1, session: remote })),
    gradeTranslation: vi.fn(),
  };
  const views: unknown[] = [];
  const makeClient = () => new LearningStudyController({ bookRevision: 1, session: initial }, (view) => views.push(view), storage, api);
  return {
    api,
    storage,
    values,
    makeClient,
    get remote() {
      return remote;
    },
  };
}

afterEach(() => vi.useRealTimers());

describe('Agent active-time command persistence', () => {
  it('includes time spent before submission and excludes saving and busy request intervals', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const client = f.makeClient();
    client.setVisible(true);
    await vi.advanceTimersByTimeAsync(1200);
    const request = deferred<LearningStudySession>();
    f.api.studyAction.mockImplementationOnce(() => request.promise);
    const action = client.act({ type: 'hint' });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.api.studyAction.mock.calls[0]?.[0].activeTimeMs).toBe(1200);
    await vi.advanceTimersByTimeAsync(5000);
    request.resolve({ ...session(), revision: 4, wordActiveTimeMs: { '11': 1200 } });
    await action;
    await vi.advanceTimersByTimeAsync(300);
    await client.act({ type: 'hint' });
    expect(f.api.studyAction.mock.calls[1]?.[0].activeTimeMs).toBe(1500);
    client.dispose();
  });

  it('retries an uncertain action with its original time and action ID', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const client = f.makeClient();
    client.setVisible(true);
    await vi.advanceTimersByTimeAsync(750);
    f.api.studyAction.mockRejectedValueOnce(new Error('connection lost'));
    await client.act({ type: 'hint' });
    const failed = f.api.studyAction.mock.calls[0]?.[0];
    await vi.advanceTimersByTimeAsync(10000);
    await client.retry();
    expect(f.api.studyAction.mock.calls[1]?.[0]).toEqual(failed);
    expect(failed?.activeTimeMs).toBe(750);
    client.dispose();
  });

  it('pauses while hidden and while a draft save is in flight', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const client = f.makeClient();
    client.setVisible(true);
    await vi.advanceTimersByTimeAsync(400);
    client.setVisible(false);
    await vi.advanceTimersByTimeAsync(15000);
    client.setVisible(true);
    await vi.advanceTimersByTimeAsync(100);
    client.edit({ spelling: 'a' });
    const request = deferred<LearningStudySession>();
    f.api.studyAction.mockImplementationOnce(() => request.promise);
    const saving = client.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.api.studyAction.mock.calls[0]?.[0].activeTimeMs).toBe(500);
    await vi.advanceTimersByTimeAsync(8000);
    request.resolve({ ...session(), revision: 4, wordActiveTimeMs: { '11': 500 } });
    await saving;
    await vi.advanceTimersByTimeAsync(200);
    await client.act({ type: 'hint' });
    expect(f.api.studyAction.mock.calls[1]?.[0].activeTimeMs).toBe(700);
    client.dispose();
  });

  it('excludes time spent waiting for AI grading and resumes when feedback becomes available', async () => {
    vi.useFakeTimers();
    const initial = { ...session(), stage: 'translation' as const };
    const f = fixture(initial);
    const client = f.makeClient();
    const result = deferred<LearningStudySession>();
    f.api.gradeTranslation.mockImplementationOnce(() => result.promise);
    client.setVisible(true);
    await vi.advanceTimersByTimeAsync(900);
    const grading = client.grade();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.api.gradeTranslation.mock.calls[0]?.[0]).toMatchObject({ activeTimeMs: 900 });
    await vi.advanceTimersByTimeAsync(12000);
    result.resolve({ ...initial, stage: 'feedback', revision: 5, wordActiveTimeMs: { '11': 900 } });
    await grading;
    await vi.advanceTimersByTimeAsync(400);
    await client.act({ type: 'next' });
    expect(f.api.studyAction.mock.calls[0]?.[0].activeTimeMs).toBe(1300);
    client.dispose();
  });

  it('restores time after refresh and saves it on exit even without an edited draft', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const first = f.makeClient();
    first.setVisible(true);
    await vi.advanceTimersByTimeAsync(1100);
    first.checkpointTime();
    first.dispose();
    await vi.advanceTimersByTimeAsync(60000);
    const restored = f.makeClient();
    restored.setVisible(true);
    await vi.advanceTimersByTimeAsync(300);
    await restored.flushForExit();
    expect(f.api.studyAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'save_time', activeTimeMs: 1400 }), expect.any(AbortSignal));
    expect(f.values.has(studyTimeKey(session()))).toBe(false);
    restored.dispose();
  });

  it('flushes edited content before exit and does not send a redundant time-only command', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const client = f.makeClient();
    client.setVisible(true);
    await vi.advanceTimersByTimeAsync(650);
    client.edit({ spelling: 'avoid' });
    await client.flushForExit();
    expect(f.api.studyAction.mock.calls.map(([command]) => command.type)).toEqual(['save_draft']);
    expect(f.api.studyAction.mock.calls[0]?.[0]).toMatchObject({ activeTimeMs: 650, spelling: 'avoid' });
    client.dispose();
  });

  it('validates cumulative server time before accepting a session', () => {
    expect(isStudySession({ ...session(), wordActiveTimeMs: { '11': 1500 } })).toBe(true);
    for (const time of [{ '11': -1 }, { '11': 1.5 }, { '99': 100 }, { '11': '100' }]) {
      expect(isStudySession({ ...session(), wordActiveTimeMs: time })).toBe(false);
    }
  });
});

it('accepts legacy grading feedback and validates new annotation positions against the submitted answer', () => {
  const snapshot = session();
  snapshot.stage = 'feedback';
  snapshot.translations.u1 = ' She go home.';
  snapshot.grades = [{ collocationId: 'u1', grade: 'incorrect', feedback: '检查动词形式。', suggestedEn: 'She goes home.' }];
  expect(isStudySession(snapshot)).toBe(true);
  snapshot.grades[0].errorSpans = [{ start: 5, end: 7, text: 'go' }];
  expect(isStudySession(snapshot)).toBe(true);
  snapshot.grades[0].errorSpans[0].start = 4;
  expect(isStudySession(snapshot)).toBe(false);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function preparedWord(topicId: number): PreparedLearningWord {
  const word = structuredClone(session().words[0]);
  return { ...word, topicId, details: { ...word.details, topicId, topicKey: { ...word.details.topicKey, topic_id: topicId } } };
}

async function settleResources() {
  for (let index = 0; index < 20; index++) await Promise.resolve();
}

describe('Agent study word preloading', () => {
  it('preloads only the next word, once, without changing drafts or the action revision', async () => {
    const initial = { ...session(), topicIds: [11, 22, 33] };
    const f = fixture(initial);
    const next = deferred<PreparedLearningWord>();
    const api = { ...f.api, prepareWord: vi.fn<(command: LearningWordPreparationCommand, signal: AbortSignal) => Promise<PreparedLearningWord>>(() => next.promise) };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    await settleResources();
    client.edit({ spelling: 'my unfinished answer' });
    next.resolve(preparedWord(22));
    await settleResources();
    expect(api.prepareWord).toHaveBeenCalledExactlyOnceWith({ sessionId: initial.id, bookRevision: 1, topicId: 22 }, expect.any(AbortSignal));
    expect(client.snapshot()).toMatchObject({ spelling: 'my unfinished answer', dirty: true, session: { revision: 3 } });
    expect(client.snapshot().session.words.map((word) => word.topicId)).toEqual([11, 22]);
    await client.flush();
    expect(f.api.studyAction.mock.calls[0]?.[0].expectedRevision).toBe(3);
    expect(client.snapshot().session.words.map((word) => word.topicId)).toEqual([11, 22]);
    expect(api.prepareWord).toHaveBeenCalledOnce();
    client.dispose();
  });

  it('reuses an unfinished preload when advancing, then restores the waiting word and preloads its successor', async () => {
    const initial = { ...session(), stage: 'listening' as const, topicIds: [11, 22, 33] };
    const f = fixture(initial);
    const next = deferred<PreparedLearningWord>();
    const third = deferred<PreparedLearningWord>();
    const api = { ...f.api, prepareWord: vi.fn((command: LearningWordPreparationCommand) => command.topicId === 22 ? next.promise : third.promise) };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    await settleResources();
    const waiting = { ...initial, currentIndex: 1, status: 'preparing' as const, stage: 'basic' as const, revision: 4 };
    f.api.studyAction.mockResolvedValueOnce(waiting);
    await client.act({ type: 'skip', reason: 'missing_resource' });
    expect(client.snapshot()).toMatchObject({ session: { status: 'preparing', currentIndex: 1 }, wordResources: { 22: { status: 'loading' } } });
    expect(api.prepareWord).toHaveBeenCalledOnce();
    f.api.getStudySession.mockResolvedValueOnce({ bookRevision: 1, session: { ...waiting, status: 'learning', words: [preparedWord(11), preparedWord(22)], revision: 5 } });
    next.resolve(preparedWord(22));
    await settleResources();
    expect(client.snapshot().session).toMatchObject({ status: 'learning', currentIndex: 1, revision: 5 });
    expect(api.prepareWord.mock.calls.map(([command]) => command.topicId)).toEqual([22, 33]);
    expect(f.api.studyAction).toHaveBeenCalledOnce();
    client.dispose();
    third.resolve(preparedWord(33));
  });

  it('keeps preload errors separate from current learning and retries only the failed word on arrival', async () => {
    const initial = { ...session(), stage: 'listening' as const, topicIds: [11, 22] };
    const f = fixture(initial);
    const api = { ...f.api, prepareWord: vi.fn().mockRejectedValueOnce(new Error('AI unavailable')).mockResolvedValueOnce(preparedWord(22)) };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    await settleResources();
    expect(client.snapshot()).toMatchObject({ error: '', retryRequired: false, wordResources: { 22: { status: 'error', error: 'AI unavailable' } } });
    const waiting = { ...initial, currentIndex: 1, status: 'preparing' as const, stage: 'basic' as const, revision: 4 };
    f.api.studyAction.mockResolvedValueOnce(waiting);
    await client.act({ type: 'skip', reason: 'missing_resource' });
    await settleResources();
    expect(api.prepareWord).toHaveBeenCalledOnce();
    f.api.getStudySession.mockResolvedValueOnce({ bookRevision: 1, session: { ...waiting, status: 'learning', words: [preparedWord(11), preparedWord(22)], revision: 5 } });
    await client.retryWord();
    await settleResources();
    expect(client.snapshot().session.status).toBe('learning');
    expect(api.prepareWord.mock.calls.map(([command]) => command.topicId)).toEqual([22, 22]);
    client.dispose();
  });

  it('retains prefetched words when grading returns an earlier resource snapshot', async () => {
    const initial = { ...session(), stage: 'translation' as const, topicIds: [11, 22], translations: { u1: 'My translation.' } };
    const f = fixture(initial);
    const next = deferred<PreparedLearningWord>();
    const grading = deferred<LearningStudySession>();
    const api = { ...f.api, prepareWord: vi.fn<(command: LearningWordPreparationCommand, signal: AbortSignal) => Promise<PreparedLearningWord>>(() => next.promise), gradeTranslation: vi.fn(() => grading.promise) };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    const submitting = client.grade();
    await settleResources();
    next.resolve(preparedWord(22));
    await settleResources();
    expect(client.snapshot().session.revision).toBe(3);
    grading.resolve({ ...initial, revision: 5, stage: 'feedback' });
    await submitting;
    expect(client.snapshot()).toMatchObject({ translations: { u1: 'My translation.' }, conflict: false, session: { stage: 'feedback', revision: 5 } });
    expect(client.snapshot().session.words.map((word) => word.topicId)).toEqual([11, 22]);
    expect(api.prepareWord).toHaveBeenCalledOnce();
    client.dispose();
  });

  it('recovers a replayed waiting action after its response was lost and the next word became ready', async () => {
    const initial = { ...session(), stage: 'listening' as const, topicIds: [11, 22] };
    const f = fixture(initial);
    const next = deferred<PreparedLearningWord>();
    const api = { ...f.api, prepareWord: vi.fn(() => next.promise) };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    f.api.studyAction.mockRejectedValueOnce(new Error('response lost'));
    await client.act({ type: 'skip', reason: 'missing_resource' });
    next.resolve(preparedWord(22));
    await settleResources();
    const waiting = { ...initial, currentIndex: 1, status: 'preparing' as const, stage: 'basic' as const, revision: 4 };
    f.api.studyAction.mockResolvedValueOnce(waiting);
    f.api.getStudySession.mockResolvedValueOnce({ bookRevision: 1, session: { ...waiting, status: 'learning', words: [preparedWord(11), preparedWord(22)], revision: 5 } });
    await client.retry();
    await settleResources();
    expect(f.api.studyAction.mock.calls[1]?.[0]).toEqual(f.api.studyAction.mock.calls[0]?.[0]);
    expect(client.snapshot()).toMatchObject({ session: { status: 'learning', currentIndex: 1, revision: 5 }, retryRequired: false });
    expect(api.prepareWord).toHaveBeenCalledOnce();
    client.dispose();
  });

  it('continues fully prepared legacy batches immediately and stops preloading at completion', async () => {
    const initial = { ...session(), stage: 'listening' as const, topicIds: [11, 22], words: [preparedWord(11), preparedWord(22)] };
    const f = fixture(initial);
    const api = { ...f.api, prepareWord: vi.fn() };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    await settleResources();
    f.api.studyAction.mockResolvedValueOnce({ ...initial, currentIndex: 1, revision: 4 });
    await client.act({ type: 'skip', reason: 'missing_resource' });
    await settleResources();
    expect(client.snapshot().session.status).toBe('learning');
    expect(f.api.getStudySession).not.toHaveBeenCalled();
    f.api.studyAction.mockResolvedValueOnce({ ...initial, currentIndex: 2, revision: 5, status: 'completed', stage: 'completed' });
    await client.act({ type: 'skip', reason: 'missing_resource' });
    await settleResources();
    expect(client.snapshot().session.status).toBe('completed');
    expect(api.prepareWord).not.toHaveBeenCalled();
    client.dispose();
  });

  it('restores a waiting batch after refresh and retries recovery without regenerating ready content', async () => {
    const initial = { ...session(), status: 'preparing' as const, stage: 'basic' as const, currentIndex: 1, topicIds: [11, 22] };
    const f = fixture(initial);
    const api = { ...f.api, prepareWord: vi.fn().mockResolvedValue(preparedWord(22)) };
    f.api.getStudySession.mockRejectedValueOnce(new Error('offline'));
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    await settleResources();
    expect(client.snapshot().wordResources[22]).toEqual({ status: 'error', error: 'offline' });
    f.api.getStudySession.mockResolvedValueOnce({ bookRevision: 1, session: { ...initial, status: 'learning', words: [preparedWord(11), preparedWord(22)], revision: 4 } });
    await client.retryWord();
    await settleResources();
    expect(client.snapshot().session).toMatchObject({ status: 'learning', revision: 4 });
    expect(api.prepareWord).toHaveBeenCalledOnce();
    client.dispose();
  });

  it('does not request or publish resources after disposal, including cancelled StrictMode setup', async () => {
    const initial = { ...session(), topicIds: [11, 22] };
    const f = fixture(initial);
    const next = deferred<PreparedLearningWord>();
    const api = { ...f.api, prepareWord: vi.fn<(command: LearningWordPreparationCommand, signal: AbortSignal) => Promise<PreparedLearningWord>>(() => next.promise) };
    const cancelled = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    cancelled.dispose();
    await settleResources();
    expect(api.prepareWord).not.toHaveBeenCalled();
    const onChange = vi.fn();
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, onChange, f.storage, api);
    await settleResources();
    const signal = api.prepareWord.mock.calls[0]?.[1];
    client.dispose();
    const calls = onChange.mock.calls.length;
    next.resolve(preparedWord(22));
    await settleResources();
    expect(signal?.aborted).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(calls);
    expect(client.snapshot().session.words).toHaveLength(1);
  });
});

describe('Agent study drafts and request ordering', () => {
  it('keeps the wrong listening choice and meaning for two seconds, then resets for a new audio round', async () => {
    vi.useFakeTimers();
    const initial = {
      ...session(),
      stage: 'listening' as const,
      listening: {
        sentence: 'I ____ driving.',
        audio: '/sentence.wav',
        options: [
          { topicId: 11, word: 'avoid', chinese: '避免' },
          { topicId: 22, word: 'apple', chinese: '苹果；苹果树' },
        ],
      },
    };
    const f = fixture(initial);
    const client = f.makeClient();
    f.api.studyAction.mockResolvedValueOnce({ ...initial, revision: 4, lastAnswer: 'incorrect' });
    const pending = client.act({ type: 'listen', topicId: 22 });
    await vi.advanceTimersByTimeAsync(0);
    expect(client.snapshot()).toMatchObject({ listeningFeedback: { topicId: 22, chinese: '苹果；苹果树' }, busy: true, listeningRound: 0 });
    await vi.advanceTimersByTimeAsync(1999);
    expect(client.snapshot().listeningFeedback?.topicId).toBe(22);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(client.snapshot()).toMatchObject({ listeningFeedback: null, busy: false, listeningRound: 1 });
    expect(client.snapshot().session.listening?.options).toEqual(initial.listening.options);
    client.dispose();
  });

  it('does not let a late legacy meaning lookup restore cleared listening feedback', async () => {
    vi.useFakeTimers();
    const initial = {
      ...session(),
      stage: 'listening' as const,
      listening: { sentence: 'I ____ driving.', audio: '/sentence.wav', options: [{ topicId: 22, word: 'apple' }] },
    };
    const f = fixture(initial);
    let finish: ((meaning: string) => void) | undefined;
    const api = {
      ...f.api,
      getOptionMeaning: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          })
      ),
    };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => undefined, f.storage, api);
    f.api.studyAction.mockResolvedValueOnce({ ...initial, revision: 4, lastAnswer: 'incorrect' });
    const pending = client.act({ type: 'listen', topicId: 22 });
    await vi.advanceTimersByTimeAsync(2000);
    await pending;
    finish?.('苹果');
    await Promise.resolve();
    await Promise.resolve();
    expect(client.snapshot().listeningFeedback).toBeNull();
    client.dispose();
  });

  it.each([false, true])('retains wrong spelling feedback for three seconds before retrying (hinted: %s)', async (hinted) => {
    vi.useFakeTimers();
    const f = fixture({ ...session(), spellingHint: hinted, spelling: hinted ? '_vo_d' : '' });
    const client = f.makeClient();
    f.api.studyAction.mockResolvedValueOnce({ ...session(), revision: 4, lastAnswer: 'incorrect' });
    const pending = client.act({ type: 'spell', answer: 'avoad' });
    await vi.advanceTimersByTimeAsync(0);
    expect(client.snapshot()).toMatchObject({ spelling: 'avoad', spellingFeedback: { hinted }, busy: true, spellingRound: 0 });
    await client.act({ type: 'spell', answer: 'avoid' });
    expect(f.api.studyAction).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(client.snapshot()).toMatchObject({ spelling: 'avoad', spellingFeedback: { hinted }, busy: true });
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(client.snapshot()).toMatchObject({ spelling: '', spellingFeedback: null, busy: false, spellingRound: 1 });
    client.dispose();
  });

  it('starts another pronunciation round after a correct hinted answer still requires independent spelling', async () => {
    const f = fixture({ ...session(), spellingHint: true });
    const client = f.makeClient();
    f.api.studyAction.mockResolvedValueOnce({ ...session(), revision: 4, lastAnswer: 'correct' });
    await client.act({ type: 'spell', answer: 'avoid' });
    expect(client.snapshot()).toMatchObject({ spelling: '', spellingRound: 1, spellingFeedback: null });
    client.dispose();
  });

  it('journals input immediately, debounces upload and removes only the acknowledged draft', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const client = f.makeClient();
    client.edit({ spelling: 'avo' });
    expect(JSON.parse(f.values.get(draftKey(session()))!).spelling).toBe('avo');
    expect(f.api.studyAction).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.api.studyAction).toHaveBeenCalledOnce();
    expect(f.remote.spelling).toBe('avo');
    expect(f.values.size).toBe(0);
    client.dispose();
  });

  it('keeps newer typing during an in-flight save and uploads it after rebasing the revision', async () => {
    const f = fixture();
    const client = f.makeClient();
    let resolve: ((value: LearningStudySession) => void) | undefined;
    f.api.studyAction.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    client.edit({ spelling: 'a' });
    const saving = client.flush();
    await Promise.resolve();
    await Promise.resolve();
    client.edit({ spelling: 'avoid' });
    resolve?.({ ...session(), revision: 4, spelling: 'a' });
    await saving;
    expect(f.api.studyAction.mock.calls[1]?.[0]).toMatchObject({ expectedRevision: 4, spelling: 'avoid' });
    expect(client.snapshot().spelling).toBe('avoid');
    expect(client.snapshot().dirty).toBe(false);
    client.dispose();
  });

  it('flushes before hints and uses the acknowledged revision for the following action', async () => {
    const f = fixture();
    const client = f.makeClient();
    client.edit({ spelling: 'avoid' });
    await client.act({ type: 'hint' });
    expect(f.api.studyAction.mock.calls.map(([command]) => command.type)).toEqual(['save_draft', 'hint']);
    expect(f.api.studyAction.mock.calls[1]?.[0].expectedRevision).toBe(4);
    client.dispose();
  });

  it('retries an uncertain write with the same action ID and preserves login-independent draft data', async () => {
    const f = fixture();
    const client = f.makeClient();
    f.api.studyAction.mockRejectedValueOnce(new Error('network failed'));
    client.edit({ spelling: 'avoid' });
    await expect(client.flush()).rejects.toThrow();
    const failed = f.api.studyAction.mock.calls[0]?.[0];
    expect(f.values.size).toBe(1);
    await client.retry();
    expect(f.api.studyAction.mock.calls[1]?.[0]).toEqual(failed);
    expect(client.snapshot().retryRequired).toBe(false);
    client.dispose();
  });

  it('restores matching drafts after refresh and refuses drafts from another version, word or account', () => {
    const value = session();
    const draft = {
      sessionId: value.id,
      revision: value.revision,
      currentIndex: 0,
      stage: 'spelling',
      spelling: 'avoid',
      translations: { u1: '' },
    };
    expect(restoreStudyDraft(value, JSON.stringify(draft))?.spelling).toBe('avoid');
    for (const patch of [{ revision: 4 }, { currentIndex: 1 }, { sessionId: 'other' }, { stage: 'translation' }]) {
      expect(restoreStudyDraft(value, JSON.stringify({ ...draft, ...patch }))).toBeNull();
    }
    expect(draftKey(value)).not.toBe(draftKey({ ...value, userId: 2 }));
    expect(draftKey(value)).not.toBe(draftKey({ ...value, bookId: 88 }));
  });

  it('restores newer local input when its own earlier upload committed just before refresh', () => {
    const value = { ...session(), revision: 4, lastActionId: 'own-save', spelling: 'a' };
    const draft = {
      sessionId: value.id,
      revision: 3,
      currentIndex: 0,
      stage: 'spelling',
      spelling: 'avoid',
      translations: { u1: '' },
      pendingActionId: 'own-save',
    };
    expect(restoreStudyDraft(value, JSON.stringify(draft))).toMatchObject({ revision: 4, spelling: 'avoid' });
    expect(restoreStudyDraft({ ...value, lastActionId: 'another-tab' }, JSON.stringify(draft))).toBeNull();
  });

  it('locks stale writes after 409 instead of overwriting another tab', async () => {
    const f = fixture();
    const client = f.makeClient();
    f.api.studyAction.mockRejectedValueOnce(new ApiError(409, '其他页面已更新'));
    await client.act({ type: 'hint' });
    expect(client.snapshot().conflict).toBe(true);
    await client.act({ type: 'hint' });
    expect(f.api.studyAction).toHaveBeenCalledOnce();
    client.dispose();
  });

  it('recovers feedback committed before a grading connection was lost without calling AI again', async () => {
    const value = { ...session(), stage: 'translation' as const, translations: { u1: 'She skips coffee.' } };
    const f = fixture(value);
    const client = f.makeClient();
    f.api.gradeTranslation.mockRejectedValueOnce(new Error('connection lost'));
    f.api.getStudySession.mockResolvedValueOnce({ bookRevision: 1, session: { ...value, revision: 5, stage: 'feedback' } });
    await client.grade();
    expect(client.snapshot().session.stage).toBe('feedback');
    expect(client.snapshot().error).toBe('');
    expect(f.api.gradeTranslation).toHaveBeenCalledOnce();
    client.dispose();
  });

  it('retains edited translations if the prerequisite draft save fails before grading starts', async () => {
    const f = fixture({ ...session(), stage: 'translation' });
    const client = f.makeClient();
    client.edit({ translations: { u1: 'My unsaved natural translation.' } });
    f.api.studyAction.mockRejectedValueOnce(new Error('offline'));
    await client.grade();
    expect(client.snapshot().translations.u1).toBe('My unsaved natural translation.');
    expect(client.snapshot().dirty).toBe(true);
    expect(f.api.gradeTranslation).not.toHaveBeenCalled();
    expect(f.api.getStudySession).not.toHaveBeenCalled();
    client.dispose();
  });

  it('aborts requests on disposal and validates prepared content and session ordering', () => {
    const f = fixture();
    const client = f.makeClient();
    client.dispose();
    expect(isStudySession(session())).toBe(true);
    expect(isStudySession({ ...session(), topicIds: [99] })).toBe(false);
    expect(isStudySession({ ...session(), grades: [{ grade: 'unknown' }] })).toBe(false);
  });
});

describe('Agent review drafts and grading', () => {
  const reviewSession = () => {
    const initial = session();
    initial.reviewTopicIds = [11];
    initial.stage = 'cloze';
    initial.clozeAnswers = { u1: ['', ''] };
    initial.clozeGrades = [];
    initial.words[0].reviewContent = {
      clozeExercises: [{ collocationId: 'u1', chinese: '她避免喝茶。', parts: ['She ', ' drinking ', '.'], answers: ['avoids', 'tea'] }],
    };
    return initial;
  };

  it('validates review snapshots and rejects malformed blanks or mismatched review identities', () => {
    const initial = reviewSession();
    expect(isStudySession(initial)).toBe(true);
    expect(translationExercises(initial.words[0])).toEqual([]);
    const legacyContent = { ...initial.words[0].reviewContent!, exercises: initial.words[0].aiContent.exercises };
    const legacy = structuredClone(initial);
    legacy.words[0].reviewContent = legacyContent;
    expect(isStudySession(legacy)).toBe(true);
    expect(translationExercises(legacy.words[0])).toEqual([]);
    expect(isStudySession({ ...initial, reviewTopicIds: [] })).toBe(false);
    const invalid = structuredClone(initial);
    invalid.words[0].reviewContent!.clozeExercises[0].parts.pop();
    expect(isStudySession(invalid)).toBe(false);
    expect(isStudySession({ ...initial, clozeAnswers: { u1: 'wrong shape' } })).toBe(false);
  });

  it('journals and saves cloze input before invoking the dedicated grader and restores committed feedback after disconnect', async () => {
    const initial = reviewSession();
    let remote = structuredClone(initial);
    const storage = new Map<string, string>();
    const api = {
      studyAction: vi.fn(async (command: StudyCommand) => {
        if (command.type === 'save_draft') remote = {
          ...remote, revision: remote.revision + 1, lastActionId: command.actionId, clozeAnswers: command.clozeAnswers,
        };
        return structuredClone(remote);
      }),
      gradeTranslation: vi.fn(),
      gradeCloze: vi.fn(async (command: { answers: Record<string, string[]>; expectedRevision: number }) => {
        expect(command.expectedRevision).toBe(remote.revision);
        expect(command.answers).toEqual({ u1: ['avoids', 'tea'] });
        remote = { ...remote, stage: 'cloze_feedback', revision: remote.revision + 2, clozeGrades: [{ collocationId: 'u1', correct: true, feedback: '' }] };
        throw new Error('connection lost after commit');
      }),
      getStudySession: vi.fn(async () => ({ bookRevision: 1, session: structuredClone(remote) })),
    };
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => {}, {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value); },
      removeItem: (key) => { storage.delete(key); },
    }, api);
    client.edit({ clozeAnswers: { u1: ['avoids', 'tea'] } });
    expect(restoreStudyDraft(initial, storage.get(draftKey(initial)) ?? null)?.clozeAnswers).toEqual({ u1: ['avoids', 'tea'] });
    await client.grade('cloze');
    expect(api.studyAction).toHaveBeenCalledTimes(1);
    expect(api.gradeCloze).toHaveBeenCalledTimes(1);
    expect(api.gradeTranslation).not.toHaveBeenCalled();
    expect(client.snapshot().session.stage).toBe('cloze_feedback');
    expect(client.snapshot().retryRequired).toBe(false);
    expect(client.snapshot().clozeAnswers).toEqual({ u1: ['avoids', 'tea'] });
    client.dispose();
  });

  it('confirms cloze feedback directly into completion without requesting translation grading', async () => {
    const initial = reviewSession();
    initial.stage = 'cloze_feedback';
    initial.clozeAnswers = { u1: ['avoid', 'tea'] };
    initial.clozeGrades = [{ collocationId: 'u1', correct: false, feedback: '第1空应填 avoids。' }];
    const f = fixture(initial);
    f.api.studyAction.mockResolvedValueOnce({ ...initial, currentIndex: 1, stage: 'completed', status: 'completed', revision: 4 });
    const client = f.makeClient();
    await client.act({ type: 'next' });
    expect(client.snapshot().session.status).toBe('completed');
    expect(f.api.studyAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'next' }), expect.any(AbortSignal));
    expect(f.api.gradeTranslation).not.toHaveBeenCalled();
    client.dispose();
  });

  it('preloads one word across the review to new-word boundary without overwriting cloze drafts', async () => {
    const initial = reviewSession();
    initial.topicIds = [11, 12, 13];
    const next = structuredClone(session().words[0]); next.topicId = 12; next.details.topicId = 12; next.details.topicKey.topic_id = 12;
    const f = fixture(initial);
    const prepareWord = vi.fn(async (command: LearningWordPreparationCommand) => {
      expect(command.topicId).toBe(12);
      return next;
    });
    const client = new LearningStudyController({ bookRevision: 1, session: initial }, () => {}, f.storage, { ...f.api, prepareWord });
    client.edit({ clozeAnswers: { u1: ['avoid', 'tea'] } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(prepareWord).toHaveBeenCalledTimes(1);
    expect(prepareWord.mock.calls[0]?.[0].topicId).toBe(12);
    expect(client.snapshot().clozeAnswers).toEqual({ u1: ['avoid', 'tea'] });
    expect(client.snapshot().session.words.map((word) => word.topicId)).toEqual([11, 12]);
    client.dispose();
  });
});
