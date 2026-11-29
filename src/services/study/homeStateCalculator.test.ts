import { describe, expect, it } from 'vitest';
import { createRecordMap, createTopicLearnRecord, type TopicLearnRecord } from '../../types/studyRecord';
import { calculateHomeState } from './homeStateCalculator';
import { completeReviewRecord } from './reviewSchedule';

const now = new Date(2026, 10, 28, 12).getTime();
const record = (topicId: number, overrides: Partial<TopicLearnRecord> = {}) => createTopicLearnRecord({
  bookId: 10, topicId, topicScore: 3, topicDay: 10, updatedAt: now, ...overrides,
});
const calculate = (records: TopicLearnRecord[], at = now) => calculateHomeState({
  records: createRecordMap(records),
  roadmap: records.map(({ topicId }) => ({ topic_id: topicId, word_level_id: 10, tag_id: 1, options: [] })),
  learnPlanCount: 2, reviewPlanCount: 2, now: at,
});

describe('due review words', () => {
  it('counts completed weak words today and excludes them from the next normal group', () => {
    const finished = completeReviewRecord(record(1, { topicDay: 0 }), true, now);
    const state = calculate([finished, record(2)]);
    expect(state.todayReviewedWords.map(word => word.topic_id)).toEqual([1]);
    expect(state.unreviewedWords.map(word => word.topic_id)).toEqual([2]);
    expect(finished.topicScore).toBe(3);
  });

  it('gives older due words priority over yesterday’s completed weak words', () => {
    const yesterday = new Date(2026, 10, 27, 12).getTime();
    const finished = completeReviewRecord(record(1, { topicDay: 1 }), true, yesterday);
    const state = calculate([finished, record(2, { topicDay: 2 }), record(3, { topicDay: 8 })]);
    expect(state.unreviewedWords.map(word => word.topic_id)).toEqual([3, 2, 1]);
    expect(state.todayReviewedWords).toEqual([]);
  });

  it('reschedules mastered words by review round and never includes new, unlearned or killed words', () => {
    const state = calculate([
      record(1, { topicScore: 5, reviewRound: 2, topicDay: 3 }),
      record(2, { topicScore: 5, reviewRound: 2, topicDay: 2 }),
      record(3, { topicScore: 5, reviewRound: 9, topicDay: 60 }),
      record(4, { isTodayNew: true }), record(5, { topicScore: -1024 }), record(6, { topicScore: -1 }),
    ]);
    expect(state.unreviewedWords.map(word => word.topic_id)).toEqual([3, 1]);
    expect(state.reviewedWords.map(word => word.topic_id)).toEqual([2]);
    expect(state.todayLearnedWords.map(word => word.topic_id)).toEqual([4]);
    expect(state.unlearnedWords.map(word => word.topic_id)).toEqual([5]);
    expect(state.killedWords.map(word => word.topic_id)).toEqual([6]);
  });

  it('keeps legacy weak words eligible and preserves roadmap order for equal due dates', () => {
    const legacy = record(2, { topicDay: 0 });
    delete legacy.lastReviewCompletedAt;
    delete legacy.nextReviewAt;
    const state = calculate([legacy, record(1, { topicDay: 0 })]);
    expect(state.unreviewedWords.map(word => word.topic_id)).toEqual([2, 1]);
  });

  it('uses remote activity age to avoid reviewing touched words again on another device today', () => {
    const state = calculate([
      record(1, { doNum: 10, topicDay: 0 }),
      record(2, { doNum: 10, topicDay: 1 }),
    ]);
    expect(state.unreviewedWords.map(word => word.topic_id)).toEqual([2]);
  });

  it('does not count a partial follow-up answer as another completed review', () => {
    const earlier = new Date(2026, 10, 27, 12).getTime();
    const finished = completeReviewRecord(record(1, { topicScore: 5, reviewRound: 1 }), false, earlier);
    const state = calculate([{ ...finished, topicDay: 0, lastDoTime: now }]);
    expect(state.todayReviewedWords).toEqual([]);
  });

  it('still counts a word killed today when its earlier review completion was on another day', () => {
    const earlier = new Date(2026, 10, 27, 12).getTime();
    const state = calculate([record(1, { topicScore: -5, topicDay: 0, lastReviewCompletedAt: earlier })]);
    expect(state.todayReviewedWords.map(word => word.topic_id)).toEqual([1]);
    expect(state.unreviewedWords).toEqual([]);
  });

  it('makes a completed weak word due at the next local midnight', () => {
    const late = new Date(2026, 10, 28, 23, 59).getTime();
    const finished = completeReviewRecord(record(1, { topicDay: 0 }), true, late);
    expect(finished.nextReviewAt).toBe(new Date(2026, 10, 29).getTime());
    expect(calculate([finished], late).unreviewedWords).toEqual([]);
    expect(calculate([finished], new Date(2026, 10, 29).getTime()).unreviewedWords).toHaveLength(1);
  });
});
