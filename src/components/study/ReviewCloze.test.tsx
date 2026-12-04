import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ClozeGrade } from '../../services/learningPreparation';
import { ReviewCloze } from './ReviewCloze';

const exercises = [{ collocationId: 'u1', chinese: '她想喝茶。', parts: ['She ', ' tea.'], answers: ['wants'] }];
const noop = () => {};
const render = (submitted: boolean, isLastWord: boolean, grades: ClozeGrade[] = []) => renderToStaticMarkup(createElement(ReviewCloze, {
  exercises, answers: { u1: ['want'] }, grades, submitted, isLastWord, busy: false,
  onChange: noop, onSubmit: noop, onNext: noop, onBlur: noop,
}));

describe('review cloze completion', () => {
  it('shows answers only after submission and offers submission while answering', () => {
    const markup = render(false, true);
    expect(markup).toContain('提交填空');
    expect(markup).not.toContain('正确填法');
    expect(markup).not.toContain('wants');
  });

  it('lets both correct and incorrect submissions advance without usage review or translation', () => {
    for (const correct of [true, false]) {
      const markup = render(true, false, [{ collocationId: 'u1', correct, feedback: correct ? '' : '第1空应填 wants。' }]);
      expect(markup).toContain('下一词');
      expect(markup).not.toContain('回顾单词用法');
      expect(markup).not.toContain('开始翻译');
      expect(markup.includes('正确填法')).toBe(!correct);
      expect(markup).toContain('readOnly');
    }
  });

  it('offers completion on the final word even when an answer is wrong', () => {
    const markup = render(true, true, [{ collocationId: 'u1', correct: false, feedback: '第1空应填 wants。' }]);
    expect(markup).toContain('完成复习');
    expect(markup).toContain('第1空应填 wants。');
    expect(markup).toContain('正确填法');
  });
});
