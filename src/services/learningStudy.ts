import { isPreparedWord, isRecord, isTopicIds, isClozeAnswers } from './learningPreparation';
import type { PreparedLearningWord, ClozeAnswers, ClozeGrade } from './learningPreparation';
import { isTranslationErrorSpans } from './translationErrors';
import type { TranslationErrorSpan } from './translationErrors';

export const gradeLabels = { perfect: '完全正确', acceptable: '大致正确', pattern_only: '句型正确', incorrect: '完全不对' };
export const stageLabels = {
  basic: '认识单词',
  collocations: '常见搭配',
  spelling: '回忆拼写',
  translation: '翻译句子',
  feedback: '翻译批改',
  listening: '例句听写',
  cloze: '搭配填空',
  cloze_feedback: '填空批改',
  review_usage: '回顾单词用法',
  completed: '学习完成',
};
export interface TranslationGrade {
  collocationId: string;
  grade: keyof typeof gradeLabels;
  feedback: string;
  suggestedEn: string;
  errorSpans?: TranslationErrorSpan[];
}
export interface LearningStudySession {
  id: string;
  userId: number;
  bookId: number;
  revision: number;
  lastActionId?: string | null;
  status: 'preparing' | 'learning' | 'completed';
  topicIds: number[];
  reviewTopicIds?: number[];
  wordActiveTimeMs?: Record<string, number>;
  clozeAnswers?: ClozeAnswers;
  clozeGrades?: ClozeGrade[];
  words: PreparedLearningWord[];
  currentIndex: number;
  stage: keyof typeof stageLabels;
  collocationIndex: number;
  spelling: string;
  translations: Record<string, string>;
  spellingHint: boolean;
  translationHints: string[];
  spellingMask: string;
  grades: TranslationGrade[];
  grading: boolean;
  lastAnswer: 'incorrect' | 'correct' | null;
  listening: { sentence: string; audio: string; options: { topicId: number; word: string; chinese?: string }[] } | null;
  skips: { topicId: number; stage: 'spelling' | 'listening'; reason: string }[];
}
export interface StudySessionEnvelope {
  bookRevision: number;
  session: LearningStudySession | null;
}
export interface StudyCommandContext {
  sessionId: string;
  bookRevision: number;
  expectedRevision: number;
  actionId: string;
  activeTimeMs?: number;
}
export type StudyActionPayload =
  | { type: 'save_time' }
  | { type: 'save_draft'; spelling: string; translations: Record<string, string>; clozeAnswers?: ClozeAnswers }
  | { type: 'hint'; collocationId?: string }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'spell'; answer: string }
  | { type: 'listen'; topicId: number }
  | { type: 'skip'; reason: 'missing_resource' | 'playback_error' };
export type StudyCommand = StudyCommandContext & StudyActionPayload;
export type GradeCommand = StudyCommandContext & { answers: Record<string, string> };
export type ClozeCommand = StudyCommandContext & { type: 'grade_cloze'; answers: ClozeAnswers };

const stringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((item) => typeof item === 'string');
const stringArray = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === 'string');

export function isStudySession(value: unknown): value is LearningStudySession {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !Number.isSafeInteger(value.userId) ||
    Number(value.userId) <= 0 ||
    !Number.isSafeInteger(value.bookId) ||
    Number(value.bookId) <= 0 ||
    !Number.isSafeInteger(value.revision) ||
    Number(value.revision) < 0 ||
    !['preparing', 'learning', 'completed'].includes(String(value.status)) ||
    !isTopicIds(value.topicIds) ||
    !Array.isArray(value.words) ||
    !value.words.every(isPreparedWord) ||
    !Number.isSafeInteger(value.currentIndex) ||
    Number(value.currentIndex) < 0 ||
    Number(value.currentIndex) > value.topicIds.length ||
    !Object.hasOwn(stageLabels, String(value.stage)) ||
    !Number.isSafeInteger(value.collocationIndex) ||
    Number(value.collocationIndex) < 0 ||
    typeof value.spelling !== 'string' ||
    !stringRecord(value.translations) ||
    typeof value.spellingHint !== 'boolean' ||
    !stringArray(value.translationHints) ||
    typeof value.spellingMask !== 'string' ||
    typeof value.grading !== 'boolean' ||
    (value.lastAnswer !== null && value.lastAnswer !== 'incorrect' && value.lastAnswer !== 'correct') ||
    !Array.isArray(value.grades) ||
    !value.grades.every(
      (item) =>
        isRecord(item) &&
        typeof item.collocationId === 'string' &&
        Object.hasOwn(gradeLabels, String(item.grade)) &&
        typeof item.feedback === 'string' &&
        typeof item.suggestedEn === 'string'
    ) ||
    !Array.isArray(value.skips) ||
    !value.skips.every(
      (item) =>
        isRecord(item) &&
        Number.isSafeInteger(item.topicId) &&
        ['spelling', 'listening'].includes(String(item.stage)) &&
        typeof item.reason === 'string'
    )
  )
    return false;
  if (
    value.listening !== null &&
    (!isRecord(value.listening) ||
      typeof value.listening.sentence !== 'string' ||
      typeof value.listening.audio !== 'string' ||
      !Array.isArray(value.listening.options) ||
      !value.listening.options.every(
        (item) =>
          isRecord(item) &&
          Number.isSafeInteger(item.topicId) &&
          typeof item.word === 'string' &&
          (item.chinese === undefined || typeof item.chinese === 'string')
      ))
  )
    return false;
  const topicIds = value.topicIds;
  const reviewIds = value.reviewTopicIds ?? [];
  if (!isTopicIds(reviewIds) || reviewIds.some((id, index) => id !== topicIds[index]) ||
    (value.wordActiveTimeMs !== undefined && (!isRecord(value.wordActiveTimeMs) ||
      Object.entries(value.wordActiveTimeMs).some(([topicId, duration]) => !topicIds.includes(Number(topicId)) ||
        !Number.isSafeInteger(duration) || Number(duration) < 0))) ||
    (value.clozeAnswers !== undefined && !isClozeAnswers(value.clozeAnswers)) ||
    (value.clozeGrades !== undefined && (!Array.isArray(value.clozeGrades) || !value.clozeGrades.every((item) =>
      isRecord(item) && typeof item.collocationId === 'string' && typeof item.correct === 'boolean' && typeof item.feedback === 'string')))) return false;
  if (value.words.some((word) => Boolean(word.reviewContent) !== reviewIds.includes(word.topicId))) return false;
  if (['cloze', 'cloze_feedback', 'review_usage'].includes(String(value.stage)) &&
    !reviewIds.includes(value.topicIds[Number(value.currentIndex)])) return false;
  const translations = value.translations;
  if (value.grades.some((item) => isRecord(item) && typeof item.collocationId === 'string' &&
    !isTranslationErrorSpans(item.errorSpans, translations[item.collocationId] ?? ''))) return false;
  if (
    value.words.length > topicIds.length ||
    value.words.some((word, index) => word.topicId !== topicIds[index])
  )
    return false;
  if (value.status === 'learning' && (Number(value.currentIndex) >= value.words.length || value.stage === 'completed')) return false;
  if (
    value.status === 'preparing' &&
    (Number(value.currentIndex) !== value.words.length || Number(value.currentIndex) >= topicIds.length || value.stage !== 'basic')
  )
    return false;
  if (
    value.status === 'completed' &&
    (value.currentIndex !== topicIds.length || value.words.length !== topicIds.length || value.stage !== 'completed')
  )
    return false;
  return true;
}

export interface StudyDraft {
  sessionId: string;
  revision: number;
  currentIndex: number;
  stage: string;
  spelling: string;
  translations: Record<string, string>;
  clozeAnswers?: ClozeAnswers;
  pendingActionId?: string;
}
export const draftKey = (session: Pick<LearningStudySession, 'userId' | 'bookId' | 'id'>) =>
  `agent-study-draft:${session.userId}:${session.bookId}:${session.id}`;
export function restoreStudyDraft(session: LearningStudySession, raw: string | null): StudyDraft | null {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!isRecord(value)) return null;
    const ownSave =
      typeof value.pendingActionId === 'string' &&
      value.pendingActionId === session.lastActionId &&
      Number(value.revision) + 1 === session.revision;
    if (
      value.sessionId !== session.id ||
      (value.revision !== session.revision && !ownSave) ||
      value.currentIndex !== session.currentIndex ||
      (value.stage !== session.stage && !(ownSave && value.stage === 'feedback' && session.stage === 'translation')) ||
      typeof value.spelling !== 'string' ||
      !stringRecord(value.translations) ||
      session.grading ||
      !['spelling', 'translation', 'feedback', 'cloze'].includes(session.stage) ||
      (value.clozeAnswers !== undefined && !isClozeAnswers(value.clozeAnswers))
    )
      return null;
    return { ...value, revision: session.revision, stage: session.stage } as unknown as StudyDraft;
  } catch {
    return null;
  }
}
