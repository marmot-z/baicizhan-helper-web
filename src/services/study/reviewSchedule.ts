import { localDate, type TopicLearnRecord } from '../../types/studyRecord';

// Calendar-day intervals by the number of successful review rounds.
const REVIEW_INTERVAL_DAYS = [1, 3, 7, 14, 30];

function dateDay(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}

export function reviewCalendarDay(timestamp = Date.now()): number {
  return dateDay(localDate(timestamp));
}

export function completedReviewToday(record: TopicLearnRecord, now = Date.now()): boolean {
  return (record.lastReviewCompletedAt ?? 0) > 0
    && reviewCalendarDay(record.lastReviewCompletedAt) === reviewCalendarDay(now);
}

function reviewIntervalDays(record: TopicLearnRecord): number {
  const round = Math.max(0, Math.floor(record.reviewRound) - 1);
  return REVIEW_INTERVAL_DAYS[Math.min(round, REVIEW_INTERVAL_DAYS.length - 1)];
}

export function completeReviewRecord(record: TopicLearnRecord, hadErrors: boolean, now: number): TopicLearnRecord {
  const nextReview = new Date(now);
  nextReview.setHours(0, 0, 0, 0);
  nextReview.setDate(nextReview.getDate() + (hadErrors ? 1 : reviewIntervalDays(record)));
  return { ...record, lastReviewCompletedAt: now, nextReviewAt: nextReview.getTime() };
}

export function reviewDueDay(record: TopicLearnRecord): number {
  // The remote API supplies a day age, not an exact completion timestamp.
  // Use it for existing records and other-device activity without inventing one.
  const activityDay = dateDay(record.normalizedDate) - record.topicDay;
  const completedAt = record.lastReviewCompletedAt ?? 0;
  if (completedAt > 0 && (record.nextReviewAt ?? 0) > 0
    && activityDay <= reviewCalendarDay(completedAt)) {
    return reviewCalendarDay(record.nextReviewAt);
  }
  const referenceDay = completedAt > 0
    ? Math.max(activityDay, reviewCalendarDay(completedAt))
    : activityDay;
  if (record.topicScore <= 4) {
    // Recorded activity (including a remote day age) gets a one-day gap. Legacy
    // records without activity remain immediately available for preparation.
    return referenceDay + (completedAt > 0 || record.doNum > 0 ? 1 : 0);
  }

  return referenceDay + reviewIntervalDays(record);
}
