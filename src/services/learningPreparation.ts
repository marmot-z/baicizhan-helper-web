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

export interface PreparedLearningWord {
  topicId: number;
  details: LearningWordDetails;
  aiContent: LearningAiContent;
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
  const ids = new Set(aiContent.collocations.map((item) => item.collocationId));
  return (
    ids.size === aiContent.collocations.length &&
    new Set(aiContent.exercises.map((item) => item.collocationId)).size === ids.size &&
    aiContent.exercises.every((item) => ids.has(item.collocationId))
  );
}
