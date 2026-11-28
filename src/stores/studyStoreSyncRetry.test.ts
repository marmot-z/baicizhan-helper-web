import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { accountSession } from '../services/accountSession';
import { ApiError } from '../services/api';
import { studyService } from '../services/studyService';
import { closeStudyDatabase } from '../services/study/database';
import { studyRecordStore } from '../services/study/recordStore';
import { installStudySyncLifecycle, syncLearningRecords } from '../services/study/syncEngine';
import { createTopicLearnRecord } from '../types/studyRecord';
import { getStudySyncScopeKey, useStudyStore } from './studyStore';

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const bookId = 410;
const book = { id: bookId, name: '测试词书', total_words_count: 100, is_word_course: false,
  group_count: 0, book_flag: 0, img: '', desc: '' };
const plan = { book_id: bookId, daily_plan_count: 5, review_plan_count: 20, learned_words_count: 0, group_id: 0 };
let now = 1_795_820_000_000;
let cleanup = () => {};

function bindAccount(accountKey: string) {
  const token = `token-${accountKey}`;
  localStorage.setItem('auth-storage', JSON.stringify({ state: { token, accountStorageId: accountKey } }));
  accountSession.invalidate();
  accountSession.bindStorageSession(token, accountKey);
  useStudyStore.getState().clearStudyData();
}

function selectBook(id: number) {
  useStudyStore.setState({
    currentBook: { ...book, id }, studyPlan: { ...plan, book_id: id },
    wordList: [], wordListBookId: id,
  });
}

async function prepareBook(id = bookId) {
  await studyRecordStore.initialize();
  await studyRecordStore.updateSyncMeta(id, {
    lastPulledAt: now, lastPulledVersion: 1, remoteSyncVer: 1, needsFullPull: false,
  });
}

beforeEach(async () => {
  await closeStudyDatabase();
  vi.restoreAllMocks();
  accountSession.setSwitching(false);
  const storage = new MemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { localStorage: storage }) });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: Object.assign(new EventTarget(), { visibilityState: 'visible' }) });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
  now = 1_795_820_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(studyService, 'getStudySyncMeta').mockImplementation(async id => ({ bookId: id, remoteSyncVer: 1, versionKnown: true }));
  vi.spyOn(studyService, 'getLearnedWords').mockResolvedValue([]);
  bindAccount('retry-account');
  selectBook(bookId);
  await prepareBook();
  cleanup = installStudySyncLifecycle(vi.fn(), () => bookId);
});

afterEach(async () => {
  cleanup();
  await closeStudyDatabase();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('manual learning sync recovery', () => {
  it('admits one manual sync per 60 seconds without forcing an unchanged full pull', async () => {
    const sync = () => useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true });
    const scope = getStudySyncScopeKey(bookId);

    expect(await sync()).toMatchObject({ download: 'synced' });
    expect(useStudyStore.getState().manualSyncRetryAfter[scope]).toBe(now + 60_000);
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(1);
    expect(studyService.getLearnedWords).not.toHaveBeenCalled();

    now += 59_999;
    expect(await sync()).toBeUndefined();
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(1);
    now++;
    await sync();
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(2);
    expect(studyService.getLearnedWords).not.toHaveBeenCalled();

    const persisted = JSON.parse(localStorage.getItem('study-storage') ?? '{}').state;
    expect(persisted).not.toHaveProperty('manualSyncRetryAfter');
    expect(persisted).not.toHaveProperty('syncFailures');
  });

  it('joins an in-flight sync without resetting its cooldown or starting another request', async () => {
    let release!: (value: { bookId: number; remoteSyncVer: number; versionKnown: boolean }) => void;
    vi.mocked(studyService.getStudySyncMeta).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const scope = getStudySyncScopeKey(bookId);
    const first = useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true });
    const admittedUntil = useStudyStore.getState().manualSyncRetryAfter[scope];
    const second = useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(1);
    release({ bookId, remoteSyncVer: 1, versionKnown: true });
    expect(await first).toMatchObject({ download: 'synced' });
    expect(await second).toMatchObject({ download: 'synced' });
    expect(useStudyStore.getState().manualSyncRetryAfter[scope]).toBe(admittedUntil);
  });

  it('preserves permission errors and the frozen queue when a retry is blocked, then recovers after cooling', async () => {
    await studyRecordStore.commitQuestionResult({
      bookId, topicId: 1, eventId: 'retry-permission',
      mutate: () => createTopicLearnRecord({ bookId, topicId: 1, topicScore: 5, doNum: 1, lastDoTime: now }),
      delta: { doneTimes: 1, wrongTimes: 0, usedTime: 100 },
    });
    const upload = vi.spyOn(studyService, 'updateDoneData')
      .mockRejectedValueOnce(new ApiError(403, 'membership required'))
      .mockResolvedValue({ resultCode: 0, syncVersion: 1 });
    const sync = () => useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true });
    const failed = await sync();
    const batch = studyRecordStore.getInflightBatch(bookId);
    const reads = vi.mocked(studyService.getStudySyncMeta).mock.calls.length;
    expect(failed).toMatchObject({ pauseReason: 'permission', pendingCount: 1 });

    expect(await sync()).toBeUndefined();
    expect(useStudyStore.getState().syncResults[bookId]).toBe(failed);
    expect(await syncLearningRecords(bookId)).toMatchObject({ pauseReason: 'permission' });
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(reads);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(studyRecordStore.getInflightBatch(bookId)).toEqual(batch);

    now += 60_000;
    expect(await sync()).toMatchObject({ upload: 'synced', download: 'synced', pendingCount: 0 });
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1][0]).toEqual(upload.mock.calls[0][0]);
    expect(studyService.getLearnedWords).toHaveBeenCalled();
    expect(useStudyStore.getState().syncResults[bookId].pauseReason).toBeUndefined();
  });

  it('does not throttle automatic recovery or keep the previous failure after it succeeds', async () => {
    vi.mocked(studyService.getStudySyncMeta).mockRejectedValueOnce(new Error('network down'));
    expect(await useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true }))
      .toMatchObject({ download: 'failed' });
    const scope = getStudySyncScopeKey(bookId);
    const admittedUntil = useStudyStore.getState().manualSyncRetryAfter[scope];

    expect(await useStudyStore.getState().syncCurrentBookState(bookId)).toMatchObject({ download: 'synced', errors: [] });
    expect(useStudyStore.getState().manualSyncRetryAfter[scope]).toBe(admittedUntil);
    expect(useStudyStore.getState().syncResults[bookId].errors).toEqual([]);
    expect(useStudyStore.getState().syncFailures[scope]).toBeUndefined();
  });

  it('keeps cooldowns when switching books and clears them for a new account', async () => {
    await useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true });
    const firstScope = getStudySyncScopeKey(bookId);
    await prepareBook(575);
    selectBook(575);
    await useStudyStore.getState().syncCurrentBookState(575, { userInitiated: true });
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(2);
    expect(Object.keys(useStudyStore.getState().manualSyncRetryAfter)).toHaveLength(2);
    selectBook(bookId);
    expect(await useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true })).toBeUndefined();
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(2);

    bindAccount('next-account');
    expect(useStudyStore.getState().manualSyncRetryAfter).toEqual({});
    selectBook(bookId);
    await prepareBook();
    expect(getStudySyncScopeKey(bookId)).not.toBe(firstScope);
    await useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true });
    expect(studyService.getStudySyncMeta).toHaveBeenCalledTimes(3);
  });

  it('does not admit offline clicks or clear an existing failure', async () => {
    const scope = getStudySyncScopeKey(bookId);
    useStudyStore.setState({ syncFailures: { [scope]: 'sync' } });
    vi.stubGlobal('navigator', { onLine: false });
    expect(await useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true })).toBeUndefined();
    expect(studyService.getStudySyncMeta).not.toHaveBeenCalled();
    expect(useStudyStore.getState().manualSyncRetryAfter).toEqual({});
    expect(useStudyStore.getState().syncFailures[scope]).toBe('sync');
  });

  it('surfaces a storage initialization failure and clears it after successful background recovery', async () => {
    const scope = getStudySyncScopeKey(bookId);
    vi.spyOn(studyRecordStore, 'initialize').mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true })).rejects.toThrow('storage unavailable');
    expect(useStudyStore.getState().syncFailures[scope]).toBe('storage');
    expect(studyService.getStudySyncMeta).not.toHaveBeenCalled();
    expect(await useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true })).toBeUndefined();
    expect(useStudyStore.getState().syncFailures[scope]).toBe('storage');

    await useStudyStore.getState().syncCurrentBookState(bookId);
    expect(useStudyStore.getState().syncFailures[scope]).toBeUndefined();
  });

  it('does not publish an old account request error into the new account', async () => {
    let reject!: (error: Error) => void;
    vi.mocked(studyService.getStudySyncMeta).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const task = useStudyStore.getState().syncCurrentBookState(bookId, { userInitiated: true });
    const completion = expect(task).rejects.toThrow('账号会话');
    await vi.waitFor(() => expect(reject).toBeTypeOf('function'));
    bindAccount('next-account');
    selectBook(bookId);
    reject(new Error('late old account error'));
    await completion;
    expect(useStudyStore.getState().syncFailures).toEqual({});
    expect(useStudyStore.getState().syncResults).toEqual({});
    expect(useStudyStore.getState().studyStateError).toBeNull();
    expect(useStudyStore.getState().manualSyncRetryAfter).toEqual({});
  });
});
