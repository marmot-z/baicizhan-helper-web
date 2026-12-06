import { isRecord, isTopicIds } from './learningPreparation';
import { gradeLabels } from './learningStudy';
import { isTranslationErrorSpans } from './translationErrors';
import type { TranslationErrorSpan } from './translationErrors';

export type SummaryStatus = 'idle' | 'generating' | 'ready' | 'failed';
export type SummaryPart = 'assessment' | 'suggestions';
export const MAX_TRANSLATION_SUGGESTIONS = 5;

export interface SummaryHistoryItem {
  sessionId: string;
  bookId: number;
  completedAt: string;
  totalWords: number;
  assessmentStatus: SummaryStatus;
  suggestionsStatus: SummaryStatus;
  score: number | null;
  evaluation: string | null;
}

export interface SummaryHistory {
  items: SummaryHistoryItem[];
  nextCursor: string | null;
}

export interface SummaryTranslationAttempt {
  evidenceId: string;
  answer: string;
  grade: keyof typeof gradeLabels;
  feedback: string;
  suggestedEn: string;
  errorSpans?: TranslationErrorSpan[];
}

export interface SummaryWord {
  topicId: number;
  word: string;
  meanings: string[];
  collocations: { collocationId: string; phrase: string; chinese: string }[];
  recorded: boolean;
  /** Completed learning rounds at the end of this batch; absent in older reports. */
  learningCount?: number | null;
  spelling: {
    attempts: number | null;
    errors: number | null;
    hintUsed: boolean | null;
    hintedCorrect: boolean | null;
    independentCorrect: boolean | null;
    skipped: boolean;
    skipReason: string | null;
  };
  listening: {
    attempts: number | null;
    errors: number | null;
    correct: boolean | null;
    skipped: boolean;
    skipReason: string | null;
  };
  translationStats: { attempts: number | null; errors: number | null };
  translations: {
    collocationId: string;
    chinese: string;
    referenceEn: string;
    hint: string;
    hintUsed: boolean | null;
    attempts: SummaryTranslationAttempt[];
  }[];
}

export interface SummaryEvidence {
  id: string;
  questionId: string;
  topicId: number;
  word: string;
  kind: 'translation' | 'spelling' | 'listening';
  answer: string;
  expectedAnswer: string;
  feedback: string;
  grade: keyof typeof gradeLabels | null;
  chinese: string | null;
  errorSpans?: TranslationErrorSpan[];
}

export interface SummaryTranslationGroup {
  errorType: string;
  rule: string;
  priority?: { level: 'basic' | 'intermediate' | 'advanced'; frequency: 'common' | 'occasional' | 'rare' };
  evidenceIds: string[];
  examples: { evidenceId: string; correctedEn: string; errorSpanIndices?: number[] }[];
}

export interface StudySummary {
  sessionId: string;
  bookId: number;
  completedAt: string;
  totalWords: number;
  newTopicIds: number[];
  reviewTopicIds: number[];
  incompleteRecords: boolean;
  metrics: {
    spellingErrors: number | null;
    listeningErrors: number | null;
    translationErrors: number | null;
    skippedStages: number;
  };
  words: SummaryWord[];
  evidence: SummaryEvidence[];
  assessment: {
    status: SummaryStatus;
    score: number | null;
    evaluation: string | null;
    error: string | null;
  };
  suggestions: {
    status: SummaryStatus;
    spellingSuggestions: { topicId: number; advice: string }[];
    translationGroups: SummaryTranslationGroup[];
    error: string | null;
  };
}

const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const nullableCount = (value: unknown): value is number | null => value === null || count(value);
const nullableBoolean = (value: unknown): value is boolean | null => value === null || typeof value === 'boolean';
const nullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
const identifier = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const status = (value: unknown): value is SummaryStatus =>
  typeof value === 'string' && ['idle', 'generating', 'ready', 'failed'].includes(value);
const score = (value: unknown): value is number | null =>
  value === null || (count(value) && value <= 100);
const grade = (value: unknown): value is keyof typeof gradeLabels =>
  typeof value === 'string' && Object.hasOwn(gradeLabels, value);

function isTranslationAttempt(value: unknown): value is SummaryTranslationAttempt {
  return isRecord(value) && identifier(value.evidenceId) && typeof value.answer === 'string' && grade(value.grade) &&
    typeof value.feedback === 'string' && typeof value.suggestedEn === 'string' && isTranslationErrorSpans(value.errorSpans, value.answer);
}

function isSummaryWord(value: unknown): value is SummaryWord {
  if (!isRecord(value) || !count(value.topicId) || value.topicId === 0 || !identifier(value.word) || !strings(value.meanings) ||
    typeof value.recorded !== 'boolean' || (value.learningCount !== undefined && value.learningCount !== null &&
      (!count(value.learningCount) || value.learningCount === 0)) ||
    !isRecord(value.spelling) || !isRecord(value.listening) ||
    !isRecord(value.translationStats) || !Array.isArray(value.translations) || !Array.isArray(value.collocations)) {
    return false;
  }

  const { spelling, listening, translationStats } = value;

  return nullableCount(spelling.attempts) && nullableCount(spelling.errors) && nullableBoolean(spelling.hintUsed) &&
    nullableBoolean(spelling.hintedCorrect) && nullableBoolean(spelling.independentCorrect) &&
    typeof spelling.skipped === 'boolean' && nullableString(spelling.skipReason) &&
    nullableCount(listening.attempts) && nullableCount(listening.errors) && nullableBoolean(listening.correct) &&
    typeof listening.skipped === 'boolean' && nullableString(listening.skipReason) &&
    nullableCount(translationStats.attempts) && nullableCount(translationStats.errors) &&
    value.collocations.every((item) => isRecord(item) && identifier(item.collocationId) &&
      typeof item.phrase === 'string' && typeof item.chinese === 'string') &&
    value.translations.every((item) => isRecord(item) && identifier(item.collocationId) && typeof item.chinese === 'string' &&
      typeof item.referenceEn === 'string' && typeof item.hint === 'string' && nullableBoolean(item.hintUsed) &&
      Array.isArray(item.attempts) && item.attempts.every(isTranslationAttempt));
}

function isEvidence(value: unknown): value is SummaryEvidence {
  return isRecord(value) && identifier(value.id) && identifier(value.questionId) && count(value.topicId) && value.topicId > 0 &&
    identifier(value.word) && ['translation', 'spelling', 'listening'].includes(String(value.kind)) &&
    typeof value.answer === 'string' && typeof value.expectedAnswer === 'string' && typeof value.feedback === 'string' &&
    (value.grade === null || grade(value.grade)) && nullableString(value.chinese) && isTranslationErrorSpans(value.errorSpans, value.answer);
}

function isTranslationGroup(value: unknown): value is SummaryTranslationGroup {
  return isRecord(value) && identifier(value.errorType) && identifier(value.rule) && strings(value.evidenceIds) &&
    value.evidenceIds.length > 0 && new Set(value.evidenceIds).size === value.evidenceIds.length &&
    (value.priority === undefined || (isRecord(value.priority) &&
      typeof value.priority.level === 'string' && ['basic', 'intermediate', 'advanced'].includes(value.priority.level) &&
      typeof value.priority.frequency === 'string' && ['common', 'occasional', 'rare'].includes(value.priority.frequency))) &&
    Array.isArray(value.examples) && value.examples.length > 0 && value.examples.every((item) =>
      isRecord(item) && identifier(item.evidenceId) && identifier(item.correctedEn) &&
      (item.errorSpanIndices === undefined || (Array.isArray(item.errorSpanIndices) && item.errorSpanIndices.length <= 32 &&
        item.errorSpanIndices.every(count) && new Set(item.errorSpanIndices).size === item.errorSpanIndices.length)));
}

export function isStudySummary(value: unknown): value is StudySummary {
  if (!isRecord(value) || !identifier(value.sessionId) || !count(value.bookId) || value.bookId === 0 || !timestamp(value.completedAt) ||
    !count(value.totalWords) || !isTopicIds(value.newTopicIds) || !isTopicIds(value.reviewTopicIds) ||
    typeof value.incompleteRecords !== 'boolean' || !isRecord(value.metrics) || !Array.isArray(value.words) ||
    !value.words.every(isSummaryWord) || value.words.length > value.totalWords ||
    (!value.incompleteRecords && value.words.length !== value.totalWords) || !Array.isArray(value.evidence) ||
    !value.evidence.every(isEvidence) || !isRecord(value.assessment) || !isRecord(value.suggestions)) {
    return false;
  }

  const { metrics, assessment, suggestions, words, evidence } = value;

  if (!nullableCount(metrics.spellingErrors) || !nullableCount(metrics.listeningErrors) || !nullableCount(metrics.translationErrors) ||
    !count(metrics.skippedStages) || !status(assessment.status) || !score(assessment.score) ||
    !nullableString(assessment.evaluation) || !nullableString(assessment.error) || !status(suggestions.status) ||
    !nullableString(suggestions.error) || !Array.isArray(suggestions.spellingSuggestions) ||
    !suggestions.spellingSuggestions.every((item) => isRecord(item) && count(item.topicId) && item.topicId > 0 && identifier(item.advice)) ||
    !Array.isArray(suggestions.translationGroups) || !suggestions.translationGroups.every(isTranslationGroup)) {
    return false;
  }

  if (assessment.status === 'ready' ? assessment.score === null || !identifier(assessment.evaluation) :
    assessment.score !== null || assessment.evaluation !== null) {
    return false;
  }

  const topics = new Map(words.map((word) => [word.topicId, word]));
  const sources = new Map(evidence.map((item) => [item.id, item]));
  const spellingTopics = suggestions.spellingSuggestions.map((item) => item.topicId);
  const groups = suggestions.translationGroups;
  const reviewTopics = new Set(value.reviewTopicIds);
  const selectedTopics = new Set([...value.newTopicIds, ...value.reviewTopicIds]);

  if (selectedTopics.size !== value.totalWords || value.newTopicIds.length + value.reviewTopicIds.length !== value.totalWords ||
    words.some((word) => !selectedTopics.has(word.topicId)) || topics.size !== words.length ||
    sources.size !== evidence.length || evidence.some((item) => !topics.has(item.topicId)) ||
    new Set(spellingTopics).size !== spellingTopics.length ||
    spellingTopics.some((topicId) => (topics.get(topicId)?.spelling.errors ?? 0) < (reviewTopics.has(topicId) ? 1 : 2)) ||
    new Set(groups.map((group) => group.errorType)).size !== groups.length) {
    return false;
  }

  return words.every((word) => word.translations.every((exercise) => exercise.attempts.every((attempt) => {
    const source = sources.get(attempt.evidenceId);

    return source?.kind === 'translation' && source.topicId === word.topicId && source.answer === attempt.answer &&
      source.grade === attempt.grade && source.questionId === `${word.topicId}:${exercise.collocationId}` &&
      JSON.stringify(source.errorSpans ?? []) === JSON.stringify(attempt.errorSpans ?? []);
  }))) && groups.every((group) => group.evidenceIds.every((id) => {
    const source = sources.get(id);

    return source?.kind === 'translation' && (source.grade === 'pattern_only' || source.grade === 'incorrect');
  }) && new Set(group.examples.map((example) => example.evidenceId)).size === group.examples.length &&
    group.examples.every((example) => group.evidenceIds.includes(example.evidenceId) &&
      (example.errorSpanIndices ?? []).every((index) => sources.get(example.evidenceId)?.errorSpans?.[index] !== undefined)));
}

export function isSummaryHistory(value: unknown): value is SummaryHistory {
  return isRecord(value) && nullableString(value.nextCursor) && Array.isArray(value.items) && value.items.every((item) =>
    isRecord(item) && identifier(item.sessionId) && count(item.bookId) && item.bookId > 0 && timestamp(item.completedAt) &&
    count(item.totalWords) && status(item.assessmentStatus) && status(item.suggestionsStatus) && score(item.score) &&
    nullableString(item.evaluation) && (item.assessmentStatus === 'ready' ? item.score !== null && identifier(item.evaluation) :
      item.score === null && item.evaluation === null)) &&
    new Set(value.items.map((item) => item.sessionId)).size === value.items.length;
}

export function formatSummaryTime(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value));
}

export function formatSummaryAttempts(errors: number | null, attempts: number | null, skipped = false): string {
  if (skipped) {
    return '已跳过';
  }

  if (errors === null || attempts === null) {
    return '未记录';
  }

  return `错 ${errors} / ${attempts} 次`;
}

export function summaryHistoryStatus(item: SummaryHistoryItem): string {
  const states = [item.assessmentStatus, item.suggestionsStatus];

  if (states.every((state) => state === 'ready')) {
    return '小结已完成';
  }

  if (states.includes('generating')) {
    return '小结整理中';
  }

  if (states.includes('failed')) {
    return '部分内容待重试';
  }

  return '待生成小结';
}
