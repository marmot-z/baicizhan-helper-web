import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LearningAgentSummaryContent } from '../pages/LearningAgentSummary';
import { formatSummaryAttempts, formatSummaryTime, isStudySummary, isSummaryHistory, summaryHistoryStatus } from './learningSummary';
import type { StudySummary, SummaryHistoryItem } from './learningSummary';

vi.mock('../stores/authStore', () => ({ useAuthStore: vi.fn() }));
vi.mock('./learningAgentService', () => ({ learningAgentService: {} }));

const fixture = (): StudySummary => ({
  sessionId: 'session-1', bookId: 77, completedAt: '2026-11-30T14:00:00.000Z', totalWords: 1,
  newTopicIds: [3], reviewTopicIds: [], incompleteRecords: false,
  metrics: { spellingErrors: 2, listeningErrors: 0, translationErrors: 1, skippedStages: 0 },
  words: [{
    topicId: 3, word: 'avoid', meanings: ['避免'], recorded: true,
    collocations: [{ collocationId: 'u1', phrase: 'avoid doing', chinese: '避免做某事' }],
    spelling: { attempts: 3, errors: 2, hintUsed: false, hintedCorrect: false, independentCorrect: true, skipped: false, skipReason: null },
    listening: { attempts: 1, errors: 0, correct: true, skipped: false, skipReason: null },
    translationStats: { attempts: 1, errors: 1 },
    translations: [{ collocationId: 'u1', chinese: '她避免开车。', referenceEn: 'She avoids driving.', hint: 'avoid 后接动名词',
      hintUsed: false, attempts: [{
        evidenceId: 'e1', answer: 'She avoids to drive.', grade: 'incorrect', feedback: 'avoid 后应接动名词。', suggestedEn: 'She avoids driving.',
      }] }],
  }],
  evidence: [{
    id: 'e1', questionId: '3:u1', topicId: 3, word: 'avoid', kind: 'translation', answer: 'She avoids to drive.',
    expectedAnswer: 'She avoids driving.', feedback: 'avoid 后应接动名词。', grade: 'incorrect', chinese: '她避免开车。',
  }],
  assessment: { status: 'ready', score: 82, evaluation: '这次掌握了常见词义，继续留意拼写与动名词搭配。', error: null },
  suggestions: { status: 'ready', error: null, spellingSuggestions: [{ topicId: 3, advice: '把 avoid 分成 a + void，分段回想后再连起来拼写。' }],
    translationGroups: [{ errorType: '动词搭配', rule: 'avoid 后接动词时，使用动名词形式。', evidenceIds: ['e1'],
      examples: [{ evidenceId: 'e1', correctedEn: 'She avoids driving.' }] }],
  },
});

const historyItem = (): SummaryHistoryItem => ({
  sessionId: 'session-1', bookId: 77, completedAt: '2026-11-30T14:00:00Z', totalWords: 1,
  assessmentStatus: 'ready', suggestionsStatus: 'ready', score: 82, evaluation: '继续留意动名词搭配。',
});

function annotatedFixture(): StudySummary {
  const summary = fixture();
  const spans = [{ start: 11, end: 13, text: 'to' }, { start: 14, end: 19, text: 'drive' }];
  summary.evidence[0].errorSpans = spans;
  summary.words[0].translations[0].attempts[0].errorSpans = spans;
  summary.suggestions.translationGroups[0].examples[0].errorSpanIndices = [0];
  return summary;
}

function reviewFixture(): StudySummary {
  const summary = fixture();
  summary.newTopicIds = [];
  summary.reviewTopicIds = [3];
  summary.words[0].learningCount = 3;
  summary.words[0].spelling.errors = 1;
  summary.words[0].spelling.attempts = 2;
  summary.words[0].listening = { attempts: null, errors: null, correct: null, skipped: false, skipReason: null };
  summary.metrics.spellingErrors = 1;
  return summary;
}

describe('learning summary validation', () => {
  it('accepts priority metadata and legacy reports but rejects unknown priority values', () => {
    const summary = fixture();
    const group = summary.suggestions.translationGroups[0];
    group.priority = { level: 'basic', frequency: 'common' };
    expect(isStudySummary(summary)).toBe(true);
    expect(isStudySummary({ ...summary, suggestions: { ...summary.suggestions,
      translationGroups: [{ ...group, priority: { level: 'expert', frequency: 'common' } }],
    } })).toBe(false);
  });

  it('validates recorded ranges, matching evidence and selected annotation references', () => {
    expect(isStudySummary(annotatedFixture())).toBe(true);
    const outside = annotatedFixture();
    outside.suggestions.translationGroups[0].examples[0].errorSpanIndices = [2];
    expect(isStudySummary(outside)).toBe(false);
    const mismatch = annotatedFixture();
    mismatch.evidence[0].errorSpans = [{ start: 0, end: 3, text: 'she' }];
    expect(isStudySummary(mismatch)).toBe(false);
    const inconsistent = annotatedFixture();
    inconsistent.words[0].translations[0].attempts[0].errorSpans = [];
    expect(isStudySummary(inconsistent)).toBe(false);
  });

  it('accepts a complete report and saved assessment history', () => {
    expect(isStudySummary(fixture())).toBe(true);
    expect(isSummaryHistory({ items: [historyItem()], nextCursor: 'opaque' })).toBe(true);
  });

  it('accepts missing word snapshots only when records are explicitly incomplete', () => {
    const summary = fixture();
    summary.totalWords = 2;
    summary.newTopicIds.push(4);
    expect(isStudySummary(summary)).toBe(false);
    summary.incompleteRecords = true;
    expect(isStudySummary(summary)).toBe(true);
    summary.totalWords = 0;
    expect(isStudySummary(summary)).toBe(false);
  });

  it('accepts saved learning rounds and legacy reports without a count, but rejects invalid counts', () => {
    const summary = fixture();
    expect(isStudySummary(summary)).toBe(true);
    summary.words[0].learningCount = null;
    expect(isStudySummary(summary)).toBe(true);
    summary.words[0].learningCount = 3;
    expect(isStudySummary(summary)).toBe(true);
    for (const learningCount of [0, -1, 1.5, '3']) {
      expect(isStudySummary({ ...summary, words: [{ ...summary.words[0], learningCount }] })).toBe(false);
    }
  });

  it('requires disjoint selected identities and a total covering both new and review words', () => {
    const summary = fixture();
    expect(isStudySummary({ ...summary, reviewTopicIds: [3] })).toBe(false);
    expect(isStudySummary({ ...summary, totalWords: 2, reviewTopicIds: [3], incompleteRecords: true })).toBe(false);
    expect(isStudySummary({ ...summary, reviewTopicIds: [4] })).toBe(false);
    expect(isStudySummary({ ...summary, newTopicIds: [4] })).toBe(false);
    summary.reviewTopicIds = [4];
    summary.totalWords = 2;
    summary.incompleteRecords = true;
    expect(isStudySummary(summary)).toBe(true);
  });

  it.each(['topic', 'kind', 'answer', 'grade', 'question'])('rejects a translation evidence %s mismatch', (field) => {
    const summary = fixture();
    const evidence = summary.evidence[0];

    if (field === 'topic') {
      evidence.topicId = 99;
    }

    if (field === 'kind') {
      evidence.kind = 'spelling';
    }

    if (field === 'answer') {
      evidence.answer = 'Unrelated answer.';
    }

    if (field === 'grade') {
      evidence.grade = 'perfect';
    }

    if (field === 'question') {
      evidence.questionId = '3:other';
    }


    expect(isStudySummary(summary)).toBe(false);
  });

  it('requires an atomic score and evaluation, including a valid zero score', () => {
    const summary = fixture();
    summary.assessment.score = 0;
    expect(isStudySummary(summary)).toBe(true);
    summary.assessment.score = 101;
    expect(isStudySummary(summary)).toBe(false);
    summary.assessment = { status: 'failed', score: null, evaluation: null, error: '稍后重试' };
    expect(isStudySummary(summary)).toBe(true);
    summary.assessment.score = 82;
    expect(isStudySummary(summary)).toBe(false);
  });

  it('keeps the new-word two-error threshold and rejects duplicate spelling advice', () => {
    const summary = fixture();
    summary.words[0].spelling.errors = 1;
    expect(isStudySummary(summary)).toBe(false);
    summary.words[0].spelling.errors = 2;
    summary.suggestions.spellingSuggestions.push(summary.suggestions.spellingSuggestions[0]);
    expect(isStudySummary(summary)).toBe(false);
  });

  it('accepts spelling advice after one review error and rejects advice without a recorded error', () => {
    const summary = reviewFixture();
    expect(isStudySummary(summary)).toBe(true);
    summary.words[0].spelling.errors = 0;
    expect(isStudySummary(summary)).toBe(false);
    summary.words[0].spelling.errors = null;
    expect(isStudySummary(summary)).toBe(false);
  });

  it('rejects invented sources, acceptable feedback, duplicate groups and examples outside their group', () => {
    const invented = fixture();
    invented.suggestions.translationGroups[0].evidenceIds = ['invented'];
    expect(isStudySummary(invented)).toBe(false);
    const acceptable = fixture();
    acceptable.evidence[0].grade = 'acceptable';
    acceptable.words[0].translations[0].attempts[0].grade = 'acceptable';
    expect(isStudySummary(acceptable)).toBe(false);
    const repeated = fixture();
    repeated.suggestions.translationGroups.push(repeated.suggestions.translationGroups[0]);
    expect(isStudySummary(repeated)).toBe(false);
    const outside = fixture();
    outside.suggestions.translationGroups[0].examples[0].evidenceId = 'outside';
    expect(isStudySummary(outside)).toBe(false);
  });

  it('rejects invalid dates, counts, identity lists and duplicate history entries', () => {
    expect(isStudySummary({ ...fixture(), completedAt: 'not a date' })).toBe(false);
    const summary = fixture();
    summary.words[0].translationStats.errors = -1;
    expect(isStudySummary(summary)).toBe(false);
    expect(isStudySummary({ ...fixture(), newTopicIds: [3, 3] })).toBe(false);
    expect(isSummaryHistory({ items: [historyItem(), historyItem()], nextCursor: null })).toBe(false);
    expect(isSummaryHistory({ items: [{ ...historyItem(), score: null }], nextCursor: null })).toBe(false);
  });
});

describe('learning summary presentation', () => {
  it('shows both word types with saved learning rounds and a New badge only on new words', () => {
    const summary = fixture();
    summary.words[0].learningCount = 1;
    const review = reviewFixture().words[0];
    review.topicId = 4;
    review.word = 'remember';
    review.translations = [];
    summary.words.unshift(review);
    summary.reviewTopicIds = [4];
    summary.totalWords = 2;
    expect(isStudySummary(summary)).toBe(true);
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(markup).toContain('新学 1 词 · 复习 1 词');
    expect(markup).toContain('<th scope="col">学习轮数</th>');
    expect(markup).toContain('第 1 轮');
    expect(markup).toContain('第 3 轮');
    const rows = markup.match(/<tr>.*?<\/tr>/g) ?? [];
    const reviewRow = rows.find((row) => row.includes('<strong lang="en">remember</strong>'))!;
    const newRow = rows.find((row) => row.includes('<strong lang="en">avoid</strong>'))!;
    expect(reviewRow).not.toContain('aria-label="新词"');
    expect(reviewRow).not.toContain('data-icon="headphones"');
    expect(reviewRow).not.toContain('听写未记录');
    expect(reviewRow).toContain('aria-label="翻译错误1次"');
    expect(newRow).toContain('aria-label="新词">New</span>');
    expect(newRow).toContain('data-icon="headphones"');
  });

  it('shows one-error review spelling advice and completed cloze sentences as translation improvements', () => {
    const summary = reviewFixture();
    summary.evidence[0].answer = 'She avoid driving.';
    summary.evidence[0].expectedAnswer = 'She avoids driving.';
    summary.words[0].translations[0].attempts[0].answer = 'She avoid driving.';
    summary.suggestions.translationGroups[0].examples[0].correctedEn = 'She avoids driving.';
    expect(isStudySummary(summary)).toBe(true);
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(markup).toContain('新学 0 词 · 复习 1 词');
    expect(markup).toContain('拼错 1 次');
    expect(markup).toContain(summary.suggestions.spellingSuggestions[0].advice);
    expect(markup).toContain('She avoid driving.');
    expect(markup).toContain('She avoids driving.');
    expect(markup).not.toContain('data-icon="headphones"');
    expect(markup).not.toContain('aria-label="新词"');
  });

  it('shows unknown learning rounds for legacy reports and encouragement for a flawless review', () => {
    const legacy = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary: fixture() }));
    expect(legacy).toMatch(/<td[^>]*>未记录<\/td>/);
    const summary = reviewFixture();
    summary.words[0].spelling.errors = 0;
    summary.words[0].spelling.attempts = 1;
    summary.words[0].translationStats.errors = 0;
    summary.metrics.spellingErrors = 0;
    summary.metrics.translationErrors = 0;
    summary.evidence[0].answer = summary.evidence[0].expectedAnswer;
    summary.evidence[0].grade = 'perfect';
    summary.evidence[0].feedback = '全部正确。';
    const attempt = summary.words[0].translations[0].attempts[0];
    attempt.answer = summary.evidence[0].answer;
    attempt.grade = 'perfect';
    attempt.feedback = '全部正确。';
    summary.suggestions.spellingSuggestions = [];
    summary.suggestions.translationGroups = [];
    summary.assessment.score = 100;
    summary.assessment.evaluation = '复习全部答对，记忆保持得很好，继续保持！';
    expect(isStudySummary(summary)).toBe(true);
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(markup).toContain(summary.assessment.evaluation);
    expect(markup).toContain('这次没有需要特别提醒的拼写或翻译问题，继续保持。');
    expect(markup).toContain('aria-label="翻译全部正确"');
    expect(markup).toContain('aria-label="拼写全部正确"');
  });

  it('shows at most five translation improvements in the saved priority order, including legacy responses', () => {
    const summary = fixture();
    const group = summary.suggestions.translationGroups[0];
    summary.suggestions.translationGroups = Array.from({ length: 8 }, (_item, index) => ({
      ...group, errorType: `复习重点${index}`, rule: `知识说明${index}`,
    }));
    expect(isStudySummary(summary)).toBe(true);
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    for (let index = 0; index < 5; index++) expect(markup).toContain(`${index + 1}. 复习重点${index}`);
    for (let index = 5; index < 8; index++) expect(markup).not.toContain(`复习重点${index}`);
    expect(markup.indexOf('复习重点0')).toBeLessThan(markup.indexOf('复习重点4'));
    expect(markup).toContain('把 avoid 分成');
  });

  it('underlines only the recorded ranges selected for each cause, including repeated examples', () => {
    const summary = annotatedFixture();
    const group = summary.suggestions.translationGroups[0];
    summary.suggestions.translationGroups.push({
      ...group, errorType: '动词形式', examples: [{ ...group.examples[0], errorSpanIndices: [1] }],
    });
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect([...markup.matchAll(/title="批注指出的错误">([^<]+)<\/span>/g)].map((match) => match[1])).toEqual(['to', 'drive']);
    expect(markup).toContain('She avoids ');
    expect(renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary: fixture() })))
      .not.toContain('title="批注指出的错误"');
  });

  it('marks missing words and safely falls back to plain text for invalid ranges', () => {
    const summary = annotatedFixture();
    summary.evidence[0].errorSpans = [{ start: 11, end: 11, text: '' }];
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(markup).toContain('aria-label="此处缺词"');
    expect(markup).toContain('She avoids ');
    summary.evidence[0].errorSpans = [{ start: 11, end: 13, text: 'wrong' }];
    const plain = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(plain).not.toContain('title="批注指出的错误"');
    expect(plain).toContain('She avoids to drive.');
  });

  it('renders model annotations as escaped text rather than HTML', () => {
    const summary = annotatedFixture();
    const answer = '<img src=x onerror=alert(1)>';
    summary.evidence[0].answer = answer;
    summary.evidence[0].errorSpans = [{ start: 0, end: answer.length, text: answer }];
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(markup).toContain('&lt;img');
    expect(markup).not.toContain('<img');
  });

  it('shows a report with an untitled assessment and a table of learning content', () => {
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary: fixture() }));
    expect(markup).not.toContain('这次学得怎么样');
    expect(markup).toContain('<h2 id="summary-words">学习内容</h2>');
    expect(markup).toContain('<h2 id="summary-suggestions">待提升项</h2>');
    expect(markup).toContain('<h3 id="spelling-advice">拼写</h3>');
    expect(markup).toContain('<h3 id="translation-advice">翻译</h3>');
    expect(markup).toContain('<strong lang="en">1. avoid</strong>');
    expect(markup).toContain('<h4>1. 动词搭配</h4>');
    expect(markup).not.toContain('记住单词拼写');
    expect(markup).not.toContain('把句子表达准确');
    expect(markup).toContain('aria-label="涉及单词：avoid"');
    expect(markup).toContain('<table');
    expect(markup).toContain('<th scope="col">单词与释义</th>');
    expect(markup).toContain('<th scope="col">固定搭配与用法</th>');
    expect(markup).toContain('<th scope="col">作答情况</th>');
    expect(markup).toContain('<th scope="row"');
    expect(markup).toContain('82');
    expect(markup).toContain('避免');
    expect(markup).toContain('avoid doing');
    expect(markup).toContain('aria-label="听写全部正确"');
    expect(markup).toContain('aria-label="翻译错误1次"');
    expect(markup).toContain('aria-label="拼写错误2次"');
    expect(markup).toContain('title="听写全部正确"');
    expect(markup).toContain('title="翻译错误1次"');
    expect(markup).toContain('data-icon="headphones"');
    expect(markup).toContain('data-icon="language"');
    expect(markup).toContain('data-icon="pen"');
    expect(markup).toContain('data-icon="check"');
    expect(markup).not.toContain('错 2 / 3 次');
    expect(markup).toContain('She avoids driving.');
    expect(markup).not.toContain('答题过程');
    expect(markup).not.toContain('首次提交');
    expect(markup).not.toContain('查看依据');
    expect(markup).not.toContain('换个句子看看');
  });

  it('shows zero scores and preserves a completed assessment when suggestions fail', () => {
    const summary = fixture();
    summary.assessment.score = 0;
    summary.suggestions = { status: 'failed', spellingSuggestions: [], translationGroups: [], error: '学习建议暂时生成失败' };
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary, onRetry: () => undefined }));
    expect(markup).toContain('本次学习评分 0 分');
    expect(markup).toContain(summary.assessment.evaluation);
    expect(markup).toContain('重新生成建议');
    expect(markup).not.toContain('重新生成评价');
  });

  it('folds additional same-category correction examples and renders the rule only once', () => {
    const summary = fixture();
    summary.evidence.push({ ...summary.evidence[0], id: 'e2', questionId: '3:u2', answer: 'I avoid to swim.' });
    const group = summary.suggestions.translationGroups[0];
    group.evidenceIds.push('e2');
    group.examples.push({ evidenceId: 'e2', correctedEn: 'I avoid swimming.' });
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(markup).toContain('还有 1 句同类问题');
    expect(markup).toContain('<details');
    expect(markup).not.toContain('<details open');
    expect(markup.split(group.rule)).toHaveLength(2);

    summary.suggestions.translationGroups.push({
      errorType: '动词形式', rule: '另一类错误的独立说明。',
      evidenceIds: [group.evidenceIds[0]], examples: [group.examples[0]],
    });
    const separateGroups = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(separateGroups).toContain('另一类错误的独立说明。');
    expect(separateGroups.split(summary.evidence[0].answer)).toHaveLength(3);
  });

  it('distinguishes skipped, unrecorded and recorded error counts', () => {
    expect(formatSummaryAttempts(0, 1)).toBe('错 0 / 1 次');
    expect(formatSummaryAttempts(null, null)).toBe('未记录');
    expect(formatSummaryAttempts(null, null, true)).toBe('已跳过');
    const summary = fixture();
    summary.words[0].spelling.errors = null;
    summary.words[0].spelling.attempts = null;
    summary.words[0].translationStats.errors = 0;
    summary.words[0].listening.skipped = true;
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary }));
    expect(markup).toContain('aria-label="拼写未记录"');
    expect(markup).toContain('aria-label="翻译全部正确"');
    expect(markup).toContain('aria-label="听写已跳过"');
    expect(markup.match(/data-icon="check"/g)).toHaveLength(1);
  });

  it('summarizes partial statuses without hiding successful assessment text', () => {
    expect(summaryHistoryStatus(historyItem())).toBe('小结已完成');
    expect(summaryHistoryStatus({ ...historyItem(), suggestionsStatus: 'failed' })).toBe('部分内容待重试');
    expect(summaryHistoryStatus({ ...historyItem(), suggestionsStatus: 'generating' })).toBe('小结整理中');
  });

  it('formats completed times in the user timezone', () => {
    expect(formatSummaryTime('2026-11-30T16:30:00Z')).toContain('2026年12月1日');
    expect(formatSummaryTime('2026-11-30T16:30:00Z')).toContain('00:30');
  });
});
