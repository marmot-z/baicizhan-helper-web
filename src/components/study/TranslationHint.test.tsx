import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LearningAiContent } from '../../services/learningPreparation';
import { TranslationHint } from './TranslationHint';

const collocations: LearningAiContent['collocations'] = [
  {
    collocationId: 'effort-into', phrase: 'put effort into doing something', chinese: '投入精力做某事，into 后接动名词。',
    exampleEn: 'She puts effort into cooking.', exampleCn: '她用心做饭。',
  },
  {
    collocationId: 'effort-to', phrase: 'make an effort to do something', chinese: '努力做某事，to 后接动词原形。',
    exampleEn: 'I make an effort to read.', exampleCn: '我努力阅读。',
  },
];
const exercise: LearningAiContent['exercises'][number] = {
  collocationId: 'effort-to', chinese: '他努力每天早起。', referenceEn: 'He makes an effort to get up early every day.',
  hint: '注意第三人称单数。',
};
const render = (value = exercise, usages = collocations) => renderToStaticMarkup(createElement(TranslationHint, {
  id: 'translation-hint-0', collocationId: value.collocationId, collocations: usages,
}));

describe('translation hints linked to learned content', () => {
  it('shows the pattern label and matching learned pattern without explanations or cached grammar reminders', () => {
    const markup = render();
    expect(markup).toContain('id="translation-hint-0"');
    expect(markup).toContain('make an effort to do something');
    expect(markup.replace(/<[^>]+>/g, '')).toBe(`句型：${collocations[1].phrase}`);
    expect(markup).not.toContain('已学句型');
    expect(markup).not.toContain(collocations[1].chinese);
    expect(markup).not.toContain(exercise.hint);
    expect(markup).not.toContain(collocations[0].phrase);
    expect(markup).not.toContain(exercise.referenceEn);
    expect(markup).not.toContain(collocations[1].exampleEn);
  });

  it('shows the other question’s own pattern rather than relying on array positions', () => {
    const markup = render({ ...exercise, collocationId: 'effort-into', hint: 'into 后接动名词。' });
    expect(markup).toContain(collocations[0].phrase);
    expect(markup).not.toContain(collocations[0].chinese);
    expect(markup).not.toContain(collocations[1].phrase);
  });

  it('omits the hint if the matching pattern is unavailable', () => {
    const markup = render(exercise, []);
    expect(markup).toBe('');
  });
});
