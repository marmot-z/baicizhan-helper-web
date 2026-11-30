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

describe('learning summary validation', () => {
  it('accepts a complete report and saved assessment history', () => {
    expect(isStudySummary(fixture())).toBe(true);
    expect(isSummaryHistory({ items: [historyItem()], nextCursor: 'opaque' })).toBe(true);
  });

  it('accepts missing word snapshots only when records are explicitly incomplete', () => {
    const summary = fixture();
    summary.totalWords = 2;
    expect(isStudySummary(summary)).toBe(false);
    summary.incompleteRecords = true;
    expect(isStudySummary(summary)).toBe(true);
    summary.totalWords = 0;
    expect(isStudySummary(summary)).toBe(false);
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

  it('rejects spelling advice below the two-error threshold and duplicate words', () => {
    const summary = fixture();
    summary.words[0].spelling.errors = 1;
    expect(isStudySummary(summary)).toBe(false);
    summary.words[0].spelling.errors = 2;
    summary.suggestions.spellingSuggestions.push(summary.suggestions.spellingSuggestions[0]);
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
  it('shows three concise sections, word meanings, collocations and error counts without answer history', () => {
    const markup = renderToStaticMarkup(createElement(LearningAgentSummaryContent, { summary: fixture() }));
    expect(markup).toContain('这次学得怎么样');
    expect(markup).toContain('学习了什么');
    expect(markup).toContain('接下来注意什么');
    expect(markup).toContain('82');
    expect(markup).toContain('避免');
    expect(markup).toContain('avoid doing');
    expect(markup).toContain('错 2 / 3 次');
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
  });

  it('distinguishes skipped, unrecorded and recorded error counts', () => {
    expect(formatSummaryAttempts(0, 1)).toBe('错 0 / 1 次');
    expect(formatSummaryAttempts(null, null)).toBe('未记录');
    expect(formatSummaryAttempts(null, null, true)).toBe('已跳过');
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
