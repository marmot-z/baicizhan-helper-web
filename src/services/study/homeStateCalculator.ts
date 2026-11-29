import type { UserRoadMapElementV2 } from '../../types';
import {
  createEmptyHomeState,
  isKilledRecord,
  isUnlearnedRecord,
  type HomeStateCalculatorInput,
  type StudyHomeState,
  type TopicLearnRecord,
} from '../../types/studyRecord';
import { completedReviewToday, reviewCalendarDay, reviewDueDay } from './reviewSchedule';

function shouldCountAsTodayReviewed(record: TopicLearnRecord, now: number): boolean {
  if (record.isTodayNew) {
    return false;
  }
  if (isKilledRecord(record)) {
    return record.topicDay === 0;
  }

  if ((record.lastReviewCompletedAt ?? 0) > 0) {
    return completedReviewToday(record, now);
  }

  // Older local data and the upstream API do not carry an explicit completion
  // timestamp. Keep their existing classification until a local review finishes.
  return record.topicDay === 0 && (record.topicScore > 4 || record.topicScore < 0);
}

function pushWord(
  collection: UserRoadMapElementV2[],
  word: UserRoadMapElementV2,
): void {
  collection.push(word);
}

export function calculateHomeState(
  input: HomeStateCalculatorInput,
): StudyHomeState {
  const increasedCount = input.increasedCount ?? 0;
  const now = input.now ?? Date.now();
  const today = reviewCalendarDay(now);
  const dueDays = new Map<number, number>();
  const result = createEmptyHomeState({
    learnPlanCount: input.learnPlanCount,
    reviewPlanCount: input.reviewPlanCount,
    increasedCount,
    planCount: input.learnPlanCount + increasedCount,
  });

  for (const word of input.roadmap) {
    const record = input.records[word.topic_id];

    if (isUnlearnedRecord(record)) {
      pushWord(result.unlearnedWords, word);
      continue;
    }

    if (isKilledRecord(record)) {
      pushWord(result.killedWords, word);
      if (record?.isTodayNew) {
        pushWord(result.todayLearnedWords, word);
      } else if (shouldCountAsTodayReviewed(record, now)) {
        pushWord(result.todayReviewedWords, word);
      }
      continue;
    }

    if (record.isTodayNew) {
      pushWord(result.todayLearnedWords, word);
      continue;
    }

    const dueDay = reviewDueDay(record);
    if (!completedReviewToday(record, now) && dueDay <= today) {
      pushWord(result.unreviewedWords, word);
      dueDays.set(word.topic_id, dueDay);
    } else {
      pushWord(result.reviewedWords, word);
    }

    if (shouldCountAsTodayReviewed(record, now)) {
      pushWord(result.todayReviewedWords, word);
    }
  }

  // Stable ties retain roadmap order; a completed group no longer blocks older
  // due words just because it appears first in the book.
  result.unreviewedWords.sort((left, right) => dueDays.get(left.topic_id)! - dueDays.get(right.topic_id)!);
  result.reviewingPoolCount = result.unreviewedWords.length;

  return result;
}
