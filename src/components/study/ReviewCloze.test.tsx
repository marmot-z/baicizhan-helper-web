import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ClozeGrade } from '../../services/learningPreparation';
import { ReviewCloze } from './ReviewCloze';

const exercises = [{ collocationId: 'u1', chinese: '她想喝茶。', parts: ['She ', ' ', '.'], answers: ['wants', 'tea'] }];
const collocations = [{
  collocationId: 'u1', phrase: 'want to do something', chinese: '表示自己想做某事',
  exampleEn: 'I want to drink some tea.', exampleCn: '我想喝点茶。',
}];
const noop = () => {};
const render = (submitted: boolean, isLastWord: boolean, grades: ClozeGrade[] = []) => renderToStaticMarkup(createElement(ReviewCloze, {
  exercises, collocations, answers: { u1: ['want', 'tea'] }, grades, submitted, isLastWord, busy: false,
  onChange: noop, onSubmit: noop, onNext: noop, onBlur: noop,
}));

describe('review cloze completion', () => {
  it('shows answers only after submission and offers submission while answering', () => {
    const markup = render(false, true);
    expect(markup).toContain('提交填空');
    expect(markup).not.toContain('正确答案：');
    expect(markup).not.toContain('wants');
    expect(markup).not.toContain('want to do something');
    expect(markup).not.toContain('表示自己想做某事');
  });

  it('lets both correct and incorrect submissions advance without usage review or translation', () => {
    for (const correct of [true, false]) {
      const markup = render(true, false, [{ collocationId: 'u1', correct, feedback: correct ? '' : '第1空应填 wants。' }]);
      expect(markup).toContain('下一词');
      expect(markup).not.toContain('回顾单词用法');
      expect(markup).not.toContain('开始翻译');
      expect(markup.includes('正确答案：')).toBe(!correct);
      expect(markup).toContain('want to do something');
      expect(markup).toContain('表示自己想做某事');
      if (!correct) expect(markup.indexOf('正确答案：')).toBeLessThan(markup.indexOf('want to do something'));
      expect(markup).toContain('readOnly');
    }
  });

  it('matches each exercise to its learned collocation even when the collocations are in a different order', () => {
    const markup = renderToStaticMarkup(createElement(ReviewCloze, {
      exercises: [...exercises, { collocationId: 'u2', chinese: '我每天给植物浇水。', parts: ['I ', ' the plants every day.'], answers: ['water'] }],
      collocations: [{
        collocationId: 'u2', phrase: 'water the plants', chinese: '给植物浇水',
        exampleEn: 'She waters the plants.', exampleCn: '她给植物浇水。',
      }, ...collocations],
      answers: { u1: ['want', 'tea'], u2: ['water'] },
      grades: [{ collocationId: 'u1', correct: false, feedback: '第1空应填 wants。' }, { collocationId: 'u2', correct: true, feedback: '' }],
      submitted: true, isLastWord: true, busy: false,
      onChange: noop, onSubmit: noop, onNext: noop, onBlur: noop,
    }));
    const articles = markup.split('<article').slice(1);
    expect(articles[0]).toContain('want to do something');
    expect(articles[0]).toContain('表示自己想做某事');
    expect(articles[0]).not.toContain('water the plants');
    expect(articles[0]).toContain('正确答案：');
    expect(articles[1]).toContain('water the plants');
    expect(articles[1]).toContain('给植物浇水');
    expect(articles[1]).not.toContain('want to do something');
    expect(articles[1]).not.toContain('正确答案：');
  });

  it('offers completion on the final word even when an answer is wrong', () => {
    const markup = render(true, true, [{ collocationId: 'u1', correct: false, feedback: '第1空应填 wants。' }]);
    expect(markup).toContain('完成复习');
    expect(markup).not.toContain('第1空应填 wants。');
    expect(markup).not.toContain('批注');
    expect(markup).toContain('正确答案：');
    expect(markup).toContain('wants tea');
    expect(markup).not.toContain(' · ');
  });
});
