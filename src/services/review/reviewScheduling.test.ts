import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { closeStudyDatabase, mutateStudyAccount } from '../study/database';
import { studyRecordStore } from '../study/recordStore';
import { createEmptyBookStateSnapshot, createTopicLearnRecord } from '../../types/studyRecord';
import { useStudyStore } from '../../stores/studyStore';
import { studyService } from '../studyService';
import { feedbackSoundPlayer } from '../../utils/feedbackSound';
import { reviewService } from './reviewService';
import { ReviewFlow } from './ReviewFlow';
import type { StudyUIModel } from '../study/types';

const bookId = 10;
const roadmap = [1, 2, 3, 4, 5, 6].map(topic_id => ({ topic_id, word_level_id: bookId, tag_id: 7, options: [] }));
let now: number;
const model = (topicId: number): StudyUIModel => ({
  topicId, word: `word-${topicId}`, collected: false,
  front: { media: null, accent: { us: '', uk: '', usAudio: '', ukAudio: '' }, chnMean: '', options: [
    { id: topicId, word: `word-${topicId}`, translation: 'ok', isCorrect: true },
    { id: topicId + 100, word: 'wrong', translation: 'wrong', isCorrect: false },
  ] },
  back: { cnMeans: [], sentences: [] },
  extensions: { enMeans: [], phrases: [], variants: [], synonyms: [], antonyms: [], similars: [] },
});
const selectedIds = async (count = 2) => (await reviewService.initializeReviewWords(bookId, count))
  .words.map(word => word.topicId);

beforeEach(async () => {
  await closeStudyDatabase();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
  await studyRecordStore.initialize();
  now = new Date(2026, 10, 19, 12).getTime();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(studyService, 'reportEvent').mockResolvedValue();
  vi.spyOn(studyService, 'saveStudyRecord').mockResolvedValue();
  vi.spyOn(studyService, 'reportFinishDailyPlan').mockResolvedValue();
  vi.spyOn(feedbackSoundPlayer, 'playCorrect').mockImplementation(() => {});
  vi.spyOn(feedbackSoundPlayer, 'playIncorrect').mockImplementation(() => {});
  vi.spyOn(studyService, 'getXModeWordDetails').mockImplementation(async (_bookId, ids) => ({
    words: ids.map(model), missingTopicIds: [],
  }));
  vi.spyOn(useStudyStore.getState(), 'syncCurrentBookState').mockImplementation(async () => {
    await studyRecordStore.normalizeDay(bookId, now);
    useStudyStore.getState().loadLocalLearnRecords(bookId);
    useStudyStore.getState().recomputeHomeState(bookId);
    return { upload: 'synced', download: 'synced', pendingCount: 0, needsFullPull: false, errors: [] };
  });
  await mutateStudyAccount(account => {
    const book = account.books[bookId] = createEmptyBookStateSnapshot();
    roadmap.forEach(word => { book.totalRecords[word.topic_id] = createTopicLearnRecord({
      bookId, topicId: word.topic_id, topicScore: 3, topicDay: 10, doNum: 3,
      updatedAt: now, lastDoTime: now - 10 * 86400000,
    }); });
  });
  useStudyStore.setState({
    wordList: roadmap, wordListBookId: bookId, preparedBookId: bookId,
    studyPlan: { book_id: bookId, learned_words_count: 6, group_id: 0, daily_plan_count: 2, review_plan_count: 2 },
  });
});
afterEach(async () => { vi.restoreAllMocks(); await closeStudyDatabase(); });

async function finishRound(withErrors: boolean) {
  const init = await reviewService.initializeReviewWords(bookId, 2);
  const ids = init.words.map(word => word.topicId);
  const flow = new ReviewFlow(init);
  const wrongOnce = new Set<number>();
  await flow.start();
  for (let step = 0; step < 100 && flow.getSnapshot().stage !== 'summary'; step++) {
    const state = flow.getSnapshot();
    if (state.choiceState) {
      const id = state.choiceState.word.topicId;
      const wrong = withErrors && !wrongOnce.has(id);
      wrongOnce.add(id);
      await flow.chooseOption(wrong ? id + 100 : id);
    } else if (state.detailState) await flow.continueFromDetail();
    else if (state.spellState) await flow.submitSpell(state.spellState.word.word);
    else throw new Error(`Unexpected stage ${state.stage}`);
  }
  expect(flow.getSnapshot().stage).toBe('summary');
  return ids;
}

describe('review scheduling across completed groups', () => {
  it('rotates to older words each day after corrected errors and eventually revisits the weak group', async () => {
    expect(await finishRound(true)).toEqual([1, 2]);
    expect(await selectedIds()).toEqual([3, 4]);
    expect(useStudyStore.getState().homeState.todayReviewedWords.map(word => word.topic_id)).toEqual([1, 2]);
    expect(studyRecordStore.getRecord(bookId, 1)?.topicScore).toBe(3);
    now += 86400000;
    expect(await finishRound(true)).toEqual([3, 4]);
    now += 86400000;
    expect(await finishRound(true)).toEqual([5, 6]);
    now += 86400000;
    expect(await selectedIds()).toEqual([1, 2]);
  });

  it('makes mastered words available again, increases their interval and retains completion after reopening', async () => {
    await finishRound(false);
    await finishRound(false);
    await finishRound(false);
    expect(await selectedIds()).toEqual([]);
    expect(useStudyStore.getState().homeState.todayReviewedWords).toHaveLength(6);
    await closeStudyDatabase();
    await studyRecordStore.initialize();
    expect(await selectedIds()).toEqual([]);
    now += 86400000;
    expect(await finishRound(false)).toEqual([1, 2]);
    expect(studyRecordStore.getRecord(bookId, 1)?.nextReviewAt).toBe(new Date(2026, 10, 23).getTime());
    now += 2 * 86400000;
    expect(await selectedIds()).toEqual([3, 4]);
  });

  it('marks completion only after spelling retries, atomically with the final saved answer', async () => {
    const init = await reviewService.initializeReviewWords(bookId, 1);
    const flow = new ReviewFlow(init);
    await flow.start();
    await flow.chooseOption(1);
    await flow.submitSpell('wrong');
    flow.clearSpellWrongOnInput();
    await flow.submitSpell('word-1');
    expect(studyRecordStore.getRecord(bookId, 1)?.lastReviewCompletedAt).toBe(0);
    vi.spyOn(studyRecordStore, 'commitQuestionResult').mockRejectedValueOnce(new Error('disk full'));
    await expect(flow.submitSpell('word-1')).rejects.toThrow('disk full');
    expect(studyRecordStore.getRecord(bookId, 1)?.lastReviewCompletedAt).toBe(0);
    await flow.submitSpell('word-1');
    expect(flow.getSnapshot().stage).toBe('summary');
    expect(studyRecordStore.getRecord(bookId, 1)).toMatchObject({
      lastReviewCompletedAt: now, nextReviewAt: new Date(2026, 10, 20).getTime(), topicScore: 3,
    });
    expect(await selectedIds()).toEqual([2, 3]);
  });

  it('keeps a fully mastered book reviewable after a long absence', async () => {
    await finishRound(false);
    await finishRound(false);
    await finishRound(false);
    now += 60 * 86400000;
    expect(await selectedIds(6)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('opens older databases without losing learned records or pending uploads', async () => {
    await finishRound(false);
    const pending = studyRecordStore.getPendingDoneRecords(bookId);
    await mutateStudyAccount(account => {
      Object.values(account.books[bookId].totalRecords).forEach(record => {
        delete record.lastReviewCompletedAt;
        delete record.nextReviewAt;
      });
    });
    await closeStudyDatabase();
    await studyRecordStore.initialize();
    expect(studyRecordStore.getAllRecords(bookId)).toHaveLength(6);
    expect(studyRecordStore.getRecord(bookId, 1)?.topicScore).toBe(5);
    expect(studyRecordStore.getPendingDoneRecords(bookId)).toEqual(pending);
    expect(await selectedIds()).toEqual([3, 4]);
  });

  it('preserves the short wrong-answer interval when an acknowledged upload pulls back a higher remote score', async () => {
    await finishRound(true);
    const batch = await studyRecordStore.freezeBatch(bookId);
    await studyRecordStore.ackBatch(bookId, batch!.batchId, 100);
    await studyRecordStore.mergeRemoteLearnedWords(bookId, [{
      topic_id: 1, score: 5, review_round: 5, used_time: 1000, wrong_times: 1, done_times: 10,
      span_days: 10, update_days: 0, created_at: 1700000000,
      spell_score: 0, listening_score: 0, chn_score: 0,
    }]);
    expect(studyRecordStore.getRecord(bookId, 1)).toMatchObject({
      topicScore: 5, lastReviewCompletedAt: now, nextReviewAt: new Date(2026, 10, 20).getTime(),
    });
    now += 86400000;
    expect(await selectedIds(6)).toContain(1);
  });

  it('restores an unfinished draft even when its already completed words are no longer due', async () => {
    const init = await reviewService.initializeReviewWords(bookId, 2);
    const flow = new ReviewFlow(init);
    await flow.start();
    await flow.chooseOption(1);
    await flow.chooseOption(2);
    await flow.submitSpell('word-1');
    expect(await selectedIds()).toEqual([3, 4]);
    const resumed = await reviewService.initializeReviewWords(bookId, 2, [1, 2]);
    const restored = ReviewFlow.restore(resumed, flow.exportState());
    await restored.resume();
    expect(restored.getSnapshot().spellState?.word.topicId).toBe(2);
    await restored.submitSpell('word-2');
    expect(restored.getSnapshot().stage).toBe('summary');
    expect(useStudyStore.getState().homeState.todayReviewedWords).toHaveLength(2);
  });
});
