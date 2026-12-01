import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TranslationGrade } from '../../services/learningStudy';
import { AnnotatedTranslation } from './AnnotatedTranslation';
import { TranslationFeedback } from './TranslationFeedback';

const answer = ' She go home and eat.';
const grade: TranslationGrade = {
  collocationId: 'u1', grade: 'incorrect', feedback: '主语是第三人称单数，检查动词形式。',
  suggestedEn: 'She goes home and eats.',
  errorSpans: [{ start: 5, end: 7, text: 'go' }, { start: 17, end: 20, text: 'eat' }],
};
const referenceEn = 'She goes home and eats.';
const annotations = (markup: string) =>
  [...markup.matchAll(/title="批注指出的错误">([^<]+)<\/span>/g)].map((match) => match[1]);

describe('study translation feedback', () => {
  it('shows every saved error in the original answer alongside feedback and the reference', () => {
    const markup = renderToStaticMarkup(createElement(TranslationFeedback, { answer, grade, referenceEn }));
    expect(annotations(markup)).toEqual(['go', 'eat']);
    expect(markup).toContain('原句: ');
    expect(markup).toContain(' She ');
    expect(markup).toContain(grade.feedback);
    expect(markup).toContain(referenceEn);
  });

  it('supports annotations in acceptable grades and marks missing words', () => {
    const markup = renderToStaticMarkup(createElement(TranslationFeedback, {
      answer, referenceEn,
      grade: { ...grade, grade: 'acceptable', errorSpans: [{ start: 5, end: 5, text: '' }] },
    }));
    expect(markup).toContain('aria-label="此处缺词"');
    expect(markup).toContain('go home and eat.');
  });

  it('keeps legacy and perfect feedback readable without inventing annotations', () => {
    for (const value of [{ ...grade, errorSpans: undefined }, { ...grade, grade: 'perfect' as const }]) {
      const markup = renderToStaticMarkup(createElement(TranslationFeedback, { answer, referenceEn, grade: value }));
      expect(annotations(markup)).toEqual([]);
      expect(markup).not.toContain('原句: ');
      expect(markup).toContain(value.feedback);
      expect(markup).toContain(referenceEn);
    }
  });

  it('does not underline stale or mismatched positions', () => {
    const markup = renderToStaticMarkup(createElement(TranslationFeedback, { answer: 'Changed answer.', grade, referenceEn }));
    expect(annotations(markup)).toEqual([]);
    expect(markup).not.toContain('原句: ');
  });
});

describe('shared translation annotations', () => {
  it('lets summaries select specific errors or explicitly omit all marks', () => {
    const markup = renderToStaticMarkup(createElement(AnnotatedTranslation, { answer, spans: grade.errorSpans, indices: [1] }));
    expect(annotations(markup)).toEqual(['eat']);
    const plain = renderToStaticMarkup(createElement(AnnotatedTranslation, { answer, spans: grade.errorSpans, indices: [] }));
    expect(annotations(plain)).toEqual([]);
    expect(plain).toContain(answer);
  });

  it('escapes original text and falls back to the original when annotations are invalid', () => {
    const answer = '<script>alert(1)</script>';
    const spans = [{ start: 0, end: answer.length, text: answer }];
    const markup = renderToStaticMarkup(createElement(AnnotatedTranslation, { answer, spans }));
    expect(markup).toContain('&lt;script&gt;');
    expect(markup).not.toContain('<script>');
    const invalid = renderToStaticMarkup(createElement(AnnotatedTranslation, { answer, spans: [{ ...spans[0], end: 100 }] }));
    expect(annotations(invalid)).toEqual([]);
    expect(invalid).toContain('&lt;script&gt;');
  });
});
