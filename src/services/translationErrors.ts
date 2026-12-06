import { isRecord } from './learningPreparation';

export interface TranslationErrorSpan {
  start: number;
  end: number;
  text: string;
}

function isSpan(value: unknown): value is TranslationErrorSpan {
  return isRecord(value) && Number.isSafeInteger(value.start) && Number(value.start) >= 0 &&
    Number.isSafeInteger(value.end) && Number(value.end) >= Number(value.start) && typeof value.text === 'string';
}

function isTextBoundary(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
}

export function isTranslationErrorSpans(value: unknown, answer: string): value is TranslationErrorSpan[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > 32 || !value.every(isSpan)) return false;
  let previous: TranslationErrorSpan | undefined;

  for (const span of value) {
    if (span.end > answer.length || answer.slice(span.start, span.end) !== span.text ||
      !isTextBoundary(answer, span.start) || !isTextBoundary(answer, span.end) ||
      (previous && (span.start < previous.end || (span.start === previous.start && span.end === previous.end)))) return false;
    previous = span;
  }

  return true;
}
