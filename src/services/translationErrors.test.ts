import { describe, expect, it } from 'vitest';
import { isTranslationErrorSpans } from './translationErrors';

describe('translation annotation boundaries', () => {
  it('supports legacy absence, insertions and exact UTF-16 ranges without trimming the answer', () => {
    const answer = ' 😀 She go home.';
    expect(isTranslationErrorSpans(undefined, answer)).toBe(true);
    expect(isTranslationErrorSpans([{ start: 8, end: 10, text: 'go' }, { start: 10, end: 10, text: '' }], answer)).toBe(true);
    expect(isTranslationErrorSpans([{ start: 2, end: 3, text: answer.slice(2, 3) }], answer)).toBe(false);
  });

  it('rejects mismatches, bounds, duplicate or overlapping ranges and oversized arrays', () => {
    const valid = { start: 4, end: 6, text: 'go' };
    for (const invalid of [
      null, {}, [{ ...valid, text: 'GO' }], [{ start: -1, end: 0, text: '' }],
      [{ start: 4, end: 20, text: 'go home.' }], [valid, valid],
      [valid, { start: 5, end: 6, text: 'o' }], Array(33).fill(valid),
    ]) expect(isTranslationErrorSpans(invalid, 'She go home.')).toBe(false);
  });
});
