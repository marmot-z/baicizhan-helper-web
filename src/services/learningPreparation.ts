export interface LearningWordDetails {
  version: 2;
  topicKey: { topic_id: number; word_level_id: number; tag_id: number };
  topicId: number;
  word: string;
  accentUs: string;
  accentUk: string;
  audioUs: string;
  audioUk: string;
  meanings: { partOfSpeech: string; chinese: string }[];
  sentences: { english: string; chinese: string; audio: string; image: string }[];
  phrases: { phrase: string; chinese: string }[];
  variants: string[];
  optionTopicIds: number[];
  options: { topicId: number; word: string; chinese?: string }[];
  unavailableOptionIds: number[];
  optionsReady: boolean;
}

export interface LearningAiContent {
  commonMeanings: { partOfSpeech: string; chinese: string }[];
  collocations: { collocationId: string; phrase: string; chinese: string; exampleEn: string; exampleCn: string }[];
  exercises: { collocationId: string; chinese: string; referenceEn: string; hint: string }[];
}

export interface LearningReviewContent {
  clozeExercises: { collocationId: string; chinese: string; parts: string[]; answers: string[] }[];
  exercises: LearningAiContent['exercises'];
}
export type ClozeAnswers = Record<string, string[]>;
export interface ClozeGrade { collocationId: string; correct: boolean; feedback: string }

export const translationExercises = (word: PreparedLearningWord) => word.reviewContent?.exercises ?? word.aiContent.exercises;

export interface PreparedLearningWord {
  topicId: number;
  details: LearningWordDetails;
  aiContent: LearningAiContent;
  reviewContent?: LearningReviewContent;
}

export interface LearningPreparationResult {
  sessionId: string | null;
  topicIds: number[];
  succeeded: number;
  failed: number;
  complete: boolean;
  readyToStudy: boolean;
}

export interface LearningWordPreparationCommand {
  sessionId: string;
  bookRevision: number;
  topicId: number;
}

export type LearningPreparationUpdate =
  | { type: 'selected'; topicIds: number[] }
  | { type: 'progress'; stage: 'loading_details' | 'generating' | 'saving'; completed: number; total: number }
  | { type: 'word_ready'; word: PreparedLearningWord }
  | { type: 'word_error'; topicId: number; message: string };

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
export const isTopicIds = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every((id) => Number.isSafeInteger(id) && id > 0) && new Set(value).size === value.length;
const strings = (value: unknown, keys: string[]) => isRecord(value) && keys.every((key) => typeof value[key] === 'string');
const objects = (value: unknown, keys: string[]) => Array.isArray(value) && value.every((item) => strings(item, keys));

export function isPreparedWord(value: unknown): value is PreparedLearningWord {
  if (!isRecord(value) || !Number.isSafeInteger(value.topicId) || Number(value.topicId) <= 0) return false;
  const { details, aiContent } = value;
  if (
    !isRecord(details) ||
    !isRecord(aiContent) ||
    details.version !== 2 ||
    details.topicId !== value.topicId ||
    !strings(details, ['word', 'accentUs', 'accentUk', 'audioUs', 'audioUk']) ||
    !String(details.word).trim() ||
    !isRecord(details.topicKey) ||
    details.topicKey.topic_id !== value.topicId ||
    !Number.isSafeInteger(details.topicKey.word_level_id) ||
    Number(details.topicKey.word_level_id) <= 0 ||
    !Number.isSafeInteger(details.topicKey.tag_id)
  )
    return false;
  if (
    !objects(details.meanings, ['partOfSpeech', 'chinese']) ||
    !objects(details.sentences, ['english', 'chinese', 'audio', 'image']) ||
    !objects(details.phrases, ['phrase', 'chinese']) ||
    !Array.isArray(details.variants) ||
    !details.variants.every((item) => typeof item === 'string') ||
    !isTopicIds(details.optionTopicIds) ||
    !isTopicIds(details.unavailableOptionIds) ||
    typeof details.optionsReady !== 'boolean' ||
    !Array.isArray(details.options) ||
    !details.options.every(
      (item) =>
        isRecord(item) &&
        Number.isSafeInteger(item.topicId) &&
        Number(item.topicId) > 0 &&
        typeof item.word === 'string' &&
        (item.chinese === undefined || typeof item.chinese === 'string')
    ) ||
    !objects(aiContent.commonMeanings, ['partOfSpeech', 'chinese']) ||
    !Array.isArray(aiContent.commonMeanings) ||
    aiContent.commonMeanings.length < 1 ||
    aiContent.commonMeanings.length > 3 ||
    !objects(aiContent.collocations, ['collocationId', 'phrase', 'chinese', 'exampleEn', 'exampleCn']) ||
    !Array.isArray(aiContent.collocations) ||
    aiContent.collocations.length < 1 ||
    aiContent.collocations.length > 3 ||
    !objects(aiContent.exercises, ['collocationId', 'chinese', 'referenceEn', 'hint']) ||
    !Array.isArray(aiContent.exercises) ||
    aiContent.exercises.length !== aiContent.collocations.length
  )
    return false;
  if (value.reviewContent !== undefined && !isReviewContent(value.reviewContent, aiContent.collocations)) return false;
  const ids = new Set(aiContent.collocations.map((item) => item.collocationId));
  return (
    ids.size === aiContent.collocations.length &&
    new Set(aiContent.exercises.map((item) => item.collocationId)).size === ids.size &&
    aiContent.exercises.every((item) => ids.has(item.collocationId))
  );
}

export function isClozeAnswers(value: unknown): value is ClozeAnswers {
  return isRecord(value) && Object.keys(value).length <= 3 && Object.values(value).every((answers) =>
    Array.isArray(answers) && answers.length <= 8 && answers.every((answer) => typeof answer === 'string' && answer.length <= 200));
}

function isReviewContent(value: unknown, collocations: Record<string, unknown>[]): value is LearningReviewContent {
  if (!isRecord(value) || !Array.isArray(value.clozeExercises) || !Array.isArray(value.exercises)) return false;
  const ids = new Set(collocations.map((item) => item.collocationId));
  const matches = (items: unknown[]) => items.length === ids.size && new Set(items.map((item) =>
    isRecord(item) ? item.collocationId : null)).size === ids.size && items.every((item) => isRecord(item) && ids.has(item.collocationId));
  return matches(value.clozeExercises) && matches(value.exercises) &&
    objects(value.exercises, ['collocationId', 'chinese', 'referenceEn', 'hint']) && value.clozeExercises.every((item) =>
      isRecord(item) && typeof item.chinese === 'string' && item.chinese.trim() &&
      Array.isArray(item.parts) && Array.isArray(item.answers) && item.answers.length >= 1 && item.answers.length <= 8 &&
      item.parts.length === item.answers.length + 1 && item.parts.every((part) => typeof part === 'string') &&
      item.parts.some((part) => typeof part === 'string' && part.trim()) &&
      item.answers.every((answer) => typeof answer === 'string' && answer.trim()));
}
