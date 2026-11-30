import { isRecord } from './learningPreparation';
import { gradeLabels } from './learningStudy';

export type SummaryTeachingStatus = 'idle' | 'generating' | 'ready' | 'failed';
export interface SummaryHistoryItem {
  sessionId: string;
  bookId: number;
  completedAt: string;
  totalWords: number;
  teachingStatus: SummaryTeachingStatus;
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
}
export interface SummaryWord {
  topicId: number;
  word: string;
  meanings: string[];
  recorded: boolean;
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
  translations: {
    collocationId: string;
    chinese: string;
    referenceEn: string;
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
}
export interface SummaryTeachingCard {
  id: string;
  kind: 'error' | 'improvement';
  category: 'grammar' | 'collocation' | 'meaning' | 'spelling' | 'expression';
  title: string;
  explanation: string;
  reminder: string;
  exampleEn: string;
  exampleCn: string;
  examples: { evidenceId: string; correctedEn: string }[];
  evidenceIds: string[];
}
export interface StudySummary {
  sessionId: string;
  bookId: number;
  completedAt: string;
  totalWords: number;
  incompleteRecords: boolean;
  metrics: {
    spellingErrors: number | null;
    listeningErrors: number | null;
    translationErrors: number | null;
    skippedStages: number;
  };
  words: SummaryWord[];
  evidence: SummaryEvidence[];
  teaching: {
    status: SummaryTeachingStatus;
    cards: SummaryTeachingCard[];
    strengths: { text: string; evidenceIds: string[] }[];
    error: string | null;
  };
}

const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const nullableCount = (value: unknown): value is number | null => value === null || count(value);
const nullableBoolean = (value: unknown): value is boolean | null => value === null || typeof value === 'boolean';
const nullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
const identifier = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const teachingStatus = (value: unknown): value is SummaryTeachingStatus =>
  typeof value === 'string' && ['idle', 'generating', 'ready', 'failed'].includes(value);
const grade = (value: unknown): value is keyof typeof gradeLabels =>
  typeof value === 'string' && Object.hasOwn(gradeLabels, value);

function isTranslationAttempt(value: unknown): value is SummaryTranslationAttempt {
  return isRecord(value) && identifier(value.evidenceId) && typeof value.answer === 'string' && grade(value.grade) &&
    typeof value.feedback === 'string' && typeof value.suggestedEn === 'string';
}

function isSummaryWord(value: unknown): value is SummaryWord {
  if (!isRecord(value) || !count(value.topicId) || value.topicId === 0 || !identifier(value.word) || !strings(value.meanings) ||
    typeof value.recorded !== 'boolean' || !isRecord(value.spelling) || !isRecord(value.listening) || !Array.isArray(value.translations)) return false;
  const { spelling, listening } = value;
  return nullableCount(spelling.attempts) && nullableCount(spelling.errors) && nullableBoolean(spelling.hintUsed) && nullableBoolean(spelling.hintedCorrect) &&
    nullableBoolean(spelling.independentCorrect) && typeof spelling.skipped === 'boolean' && nullableString(spelling.skipReason) &&
    nullableCount(listening.attempts) && nullableCount(listening.errors) && nullableBoolean(listening.correct) &&
    typeof listening.skipped === 'boolean' && nullableString(listening.skipReason) && value.translations.every((item) =>
      isRecord(item) && identifier(item.collocationId) && typeof item.chinese === 'string' && typeof item.referenceEn === 'string' &&
      nullableBoolean(item.hintUsed) && Array.isArray(item.attempts) && item.attempts.every(isTranslationAttempt));
}

function isEvidence(value: unknown): value is SummaryEvidence {
  return isRecord(value) && identifier(value.id) && identifier(value.questionId) && count(value.topicId) && value.topicId > 0 && identifier(value.word) &&
    ['translation', 'spelling', 'listening'].includes(String(value.kind)) && typeof value.answer === 'string' &&
    typeof value.expectedAnswer === 'string' && typeof value.feedback === 'string' &&
    (value.grade === null || grade(value.grade)) && nullableString(value.chinese);
}

function isTeachingCard(value: unknown): value is SummaryTeachingCard {
  return isRecord(value) && identifier(value.id) && ['error', 'improvement'].includes(String(value.kind)) &&
    ['grammar', 'collocation', 'meaning', 'spelling', 'expression'].includes(String(value.category)) &&
    identifier(value.title) && identifier(value.explanation) && typeof value.reminder === 'string' &&
    identifier(value.exampleEn) && identifier(value.exampleCn) && strings(value.evidenceIds) &&
    value.evidenceIds.length > 0 && new Set(value.evidenceIds).size === value.evidenceIds.length && Array.isArray(value.examples) && value.examples.every((item) =>
      isRecord(item) && identifier(item.evidenceId) && identifier(item.correctedEn));
}

export function isStudySummary(value: unknown): value is StudySummary {
  if (!isRecord(value) || !identifier(value.sessionId) || !count(value.bookId) || value.bookId === 0 || !timestamp(value.completedAt) ||
    !count(value.totalWords) || typeof value.incompleteRecords !== 'boolean' || !isRecord(value.metrics) ||
    !Array.isArray(value.words) || !value.words.every(isSummaryWord) || value.words.length > value.totalWords ||
    (!value.incompleteRecords && value.words.length !== value.totalWords) ||
    !Array.isArray(value.evidence) || !value.evidence.every(isEvidence) || !isRecord(value.teaching)) return false;
  const { metrics, teaching, words, evidence } = value;
  if (!nullableCount(metrics.spellingErrors) || !nullableCount(metrics.listeningErrors) || !nullableCount(metrics.translationErrors) ||
    !count(metrics.skippedStages) || !teachingStatus(teaching.status) || !Array.isArray(teaching.cards) ||
    teaching.cards.length > 3 || !teaching.cards.every(isTeachingCard) || !nullableString(teaching.error) || !Array.isArray(teaching.strengths) ||
    !teaching.strengths.every((item) => isRecord(item) && identifier(item.text) && strings(item.evidenceIds) && item.evidenceIds.length > 0)) return false;
  const topics = new Set(words.map((word) => word.topicId));
  const evidenceIds = new Set(evidence.map((item) => item.id));
  if (topics.size !== words.length || evidenceIds.size !== evidence.length ||
    evidence.some((item) => !topics.has(item.topicId)) || new Set(teaching.cards.map((item) => item.id)).size !== teaching.cards.length) return false;
  const hasEvidence = (id: string) => evidenceIds.has(id);
  return words.every((word) => word.translations.every((exercise) => exercise.attempts.every((attempt) => {
    const source = evidence.find((item) => item.id === attempt.evidenceId);
    return source?.kind === 'translation' && source.topicId === word.topicId && source.answer === attempt.answer &&
      source.grade === attempt.grade && source.questionId === `${word.topicId}:${exercise.collocationId}`;
  }))) &&
    teaching.cards.every((card) => card.evidenceIds.every(hasEvidence) &&
      new Set(card.examples.map((example) => example.evidenceId)).size === card.examples.length &&
      card.examples.every((example) => card.evidenceIds.includes(example.evidenceId))) &&
    teaching.strengths.every((item) => item.evidenceIds.every(hasEvidence));
}

export function isSummaryHistory(value: unknown): value is SummaryHistory {
  return isRecord(value) && nullableString(value.nextCursor) && Array.isArray(value.items) && value.items.every((item) =>
    isRecord(item) && identifier(item.sessionId) && count(item.bookId) && item.bookId > 0 && timestamp(item.completedAt) &&
    count(item.totalWords) && teachingStatus(item.teachingStatus)) &&
    new Set(value.items.map((item) => item.sessionId)).size === value.items.length;
}

export function formatSummaryTime(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value));
}

export function summaryWordTags(word: SummaryWord): { text: string; tone?: 'good' | 'warning' }[] {
  const tags: { text: string; tone?: 'good' | 'warning' }[] = [];
  if (!word.recorded) tags.push({ text: '部分学习过程未记录' });
  if (word.spelling.skipped) tags.push({ text: '拼写环节已跳过' });
  else if (word.spelling.independentCorrect) {
    tags.push({ text: word.spelling.errors ? `拼写重试 ${word.spelling.errors} 次后独立答对` : '拼写独立答对', tone: 'good' });
  } else if (word.spelling.attempts === null) tags.push({ text: '拼写记录不足' });
  if (word.spelling.hintUsed) tags.push({ text: '使用过拼写提示' });
  if (word.spelling.hintedCorrect) tags.push({ text: '曾在提示后答对' });
  const attempts = word.translations.flatMap((item) => item.attempts);
  if (attempts.length) {
    const finalGrades = word.translations.flatMap((item) => item.attempts.length ? [item.attempts[item.attempts.length - 1].grade] : []);
    if (finalGrades.some((item) => item === 'incorrect' || item === 'pattern_only')) tags.push({ text: '翻译仍需留意', tone: 'warning' });
    else if (finalGrades.some((item) => item === 'acceptable')) tags.push({ text: '翻译大致正确' });
    else tags.push({ text: '翻译表达准确', tone: 'good' });
    if (word.translations.some((item) => item.attempts.length > 1)) tags.push({ text: '修改后重新提交过' });
  } else tags.push({ text: '翻译记录不足' });
  if (word.translations.some((item) => item.hintUsed)) tags.push({ text: '使用过翻译提示' });
  if (word.listening.skipped) tags.push({ text: '听辨环节已跳过' });
  else if (word.listening.correct) tags.push({
    text: word.listening.errors ? `听辨重试 ${word.listening.errors} 次后答对` : word.listening.attempts === 1 ? '听辨一次答对' : '听辨已答对', tone: 'good',
  });
  else if (word.listening.attempts === null) tags.push({ text: '听辨记录不足' });
  return tags;
}

export function summaryErrorWordCount(summary: StudySummary): { count: number; complete: boolean } {
  const count = summary.words.filter((word) => (word.spelling.errors ?? 0) > 0 || (word.listening.errors ?? 0) > 0 ||
    word.translations.some((exercise) => exercise.attempts.some((attempt) => attempt.grade === 'pattern_only' || attempt.grade === 'incorrect')) ||
    summary.evidence.some((item) => item.topicId === word.topicId && (item.grade === 'pattern_only' || item.grade === 'incorrect'))).length;
  return {
    count,
    complete: !summary.incompleteRecords && summary.words.every((word) => word.recorded &&
      (word.spelling.skipped || word.spelling.errors !== null) && (word.listening.skipped || word.listening.errors !== null) &&
      word.translations.every((exercise) => exercise.attempts.length > 0)),
  };
}
