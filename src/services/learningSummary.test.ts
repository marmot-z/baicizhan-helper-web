import { describe, expect, it } from 'vitest';
import { formatSummaryTime, isStudySummary, isSummaryHistory, summaryErrorWordCount, summaryWordTags } from './learningSummary';
import type { StudySummary } from './learningSummary';

const fixture = (): StudySummary => ({
  sessionId: 'session-1', bookId: 77, completedAt: '2026-11-30T14:00:00.000Z', totalWords: 1, incompleteRecords: false,
  metrics: { spellingErrors: 0, listeningErrors: 0, translationErrors: 0, skippedStages: 0 },
  words: [{
    topicId: 3, word: 'avoid', meanings: ['避免'], recorded: true,
    spelling: { attempts: 1, errors: 0, hintUsed: false, hintedCorrect: false, independentCorrect: true, skipped: false, skipReason: null },
    listening: { attempts: 1, errors: 0, correct: true, skipped: false, skipReason: null },
    translations: [{ collocationId: 'u1', chinese: '她避免开车。', referenceEn: 'She avoids driving.', hintUsed: false, attempts: [{
      evidenceId: 'e1', answer: 'She avoid driving.', grade: 'acceptable', feedback: '动词应使用第三人称单数。', suggestedEn: 'She avoids driving.',
    }] }],
  }],
  evidence: [{
    id: 'e1', questionId: '3:u1', topicId: 3, word: 'avoid', kind: 'translation', answer: 'She avoid driving.', expectedAnswer: 'She avoids driving.',
    feedback: '动词应使用第三人称单数。', grade: 'acceptable', chinese: '她避免开车。',
  }],
  teaching: { status: 'ready', error: null, strengths: [], cards: [{
    id: 'subject-verb', kind: 'error', category: 'grammar', title: '主谓一致', explanation: '一般现在时肯定句中，第三人称单数主语的实义动词使用三单形式。',
    reminder: '遇到 does 或情态动词时使用原形。', exampleEn: 'He avoids coffee.', exampleCn: '他不喝咖啡。',
    evidenceIds: ['e1'], examples: [{ evidenceId: 'e1', correctedEn: 'She avoids driving.' }],
  }] },
});

describe('learning summary validation', () => {
  it('accepts a complete summary and cursor history with documented identities', () => {
    expect(isStudySummary(fixture())).toBe(true);
    expect(isSummaryHistory({ items: [{ sessionId: 'session-1', bookId: 77, completedAt: '2026-11-30T14:00:00Z', totalWords: 1, teachingStatus: 'ready' }], nextCursor: 'opaque' })).toBe(true);
  });

  it('accepts missing old word snapshots only when records are explicitly incomplete', () => {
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
    if (field === 'topic') evidence.topicId = 99;
    if (field === 'kind') evidence.kind = 'spelling';
    if (field === 'answer') evidence.answer = 'Unrelated answer.';
    if (field === 'grade') evidence.grade = 'perfect';
    if (field === 'question') evidence.questionId = '3:other';
    expect(isStudySummary(summary)).toBe(false);
  });

  it('rejects invented sources, examples outside the card, repeated cards and too many cards', () => {
    const summary = fixture();
    summary.teaching.cards[0].evidenceIds = ['invented'];
    expect(isStudySummary(summary)).toBe(false);
    const outside = fixture();
    outside.evidence.push({ ...outside.evidence[0], id: 'e2' });
    outside.teaching.cards[0].examples[0].evidenceId = 'e2';
    expect(isStudySummary(outside)).toBe(false);
    const repeated = fixture();
    repeated.teaching.cards.push(repeated.teaching.cards[0]);
    expect(isStudySummary(repeated)).toBe(false);
    const excessive = fixture();
    excessive.teaching.cards = Array.from({ length: 4 }, (_, index) => ({ ...excessive.teaching.cards[0], id: `card-${index}` }));
    expect(isStudySummary(excessive)).toBe(false);
  });

  it('rejects invalid dates, negative counts and duplicate history entries', () => {
    expect(isStudySummary({ ...fixture(), completedAt: 'not a date' })).toBe(false);
    const summary = fixture();
    summary.words[0].spelling.errors = -1;
    expect(isStudySummary(summary)).toBe(false);
    const item = { sessionId: 'same', bookId: 77, completedAt: '2026-11-30T14:00:00Z', totalWords: 1, teachingStatus: 'idle' };
    expect(isSummaryHistory({ items: [item, item], nextCursor: null })).toBe(false);
  });
});

describe('learning summary presentation', () => {
  it('distinguishes using a hint, answering with a hint and independently answering correctly', () => {
    const word = fixture().words[0];
    word.spelling.hintUsed = true;
    let labels = summaryWordTags(word).map((item) => item.text);
    expect(labels).toContain('使用过拼写提示');
    expect(labels).not.toContain('曾在提示后答对');
    word.spelling.hintedCorrect = true;
    word.spelling.errors = 2;
    labels = summaryWordTags(word).map((item) => item.text);
    expect(labels).toContain('曾在提示后答对');
    expect(labels).toContain('拼写重试 2 次后独立答对');
  });

  it('preserves known skips and saved translation feedback in partially recorded words', () => {
    const word = fixture().words[0];
    word.recorded = false;
    word.spelling.skipped = true;
    word.listening.attempts = null;
    word.listening.errors = null;
    word.listening.correct = true;
    const labels = summaryWordTags(word).map((item) => item.text);
    expect(labels).toContain('部分学习过程未记录');
    expect(labels).toContain('拼写环节已跳过');
    expect(labels).toContain('翻译大致正确');
    expect(labels).toContain('听辨已答对');
    expect(labels).not.toContain('听辨一次答对');
  });

  it('counts words with any historical counted error, and does not count acceptable grammar feedback', () => {
    const summary = fixture();
    expect(summaryErrorWordCount(summary)).toEqual({ count: 0, complete: true });
    const exercise = summary.words[0].translations[0];
    exercise.attempts = [{ ...exercise.attempts[0], grade: 'incorrect' }, { ...exercise.attempts[0], evidenceId: 'last', grade: 'perfect' }];
    expect(summaryErrorWordCount(summary)).toEqual({ count: 1, complete: true });
    summary.incompleteRecords = true;
    expect(summaryErrorWordCount(summary)).toEqual({ count: 1, complete: false });
  });

  it('keeps confirmed spelling mistakes in the lower bound when aggregate history is incomplete', () => {
    const summary = fixture();
    summary.incompleteRecords = true;
    summary.words[0].recorded = false;
    summary.words[0].spelling.errors = null;
    summary.evidence.push({ ...summary.evidence[0], id: 'spelling-error', questionId: '3:spelling', kind: 'spelling', grade: 'incorrect' });
    expect(summaryErrorWordCount(summary)).toEqual({ count: 1, complete: false });
  });

  it('formats completed times in the user timezone', () => {
    expect(formatSummaryTime('2026-11-30T16:30:00Z')).toContain('2026年12月1日');
    expect(formatSummaryTime('2026-11-30T16:30:00Z')).toContain('00:30');
  });
});
