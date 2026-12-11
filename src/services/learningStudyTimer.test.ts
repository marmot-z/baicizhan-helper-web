import { describe, expect, it } from 'vitest';
import { LearningStudyTimer, studyTimeKey } from './learningStudyTimer';
import type { LearningStudySession } from './learningStudy';

const session = {
  id: 'batch-one', userId: 1, bookId: 3, topicIds: [11, 22], currentIndex: 0,
  status: 'learning' as LearningStudySession['status'], wordActiveTimeMs: { '11': 300 },
};

function fixture() {
  let now = 0;
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };

  return { storage, values, now: () => now, advance: (milliseconds: number) => { now += milliseconds; } };
}

describe('Agent per-word active time', () => {
  it('counts only enabled learning intervals and starts each following word from its own watermark', () => {
    const f = fixture();
    const timer = new LearningStudyTimer(session, f.storage, f.now);
    f.advance(10000);
    timer.update(session, true);
    f.advance(1200);
    timer.update(session, false);
    f.advance(30000);
    expect(timer.current()).toBe(1500);
    timer.update({ ...session, status: 'preparing', currentIndex: 1 }, true);
    f.advance(20000);
    expect(timer.current()).toBe(0);
    timer.update({ ...session, currentIndex: 1 }, true);
    f.advance(700);
    expect(timer.current()).toBe(700);
    expect(JSON.parse(f.values.get(studyTimeKey(session))!)).toEqual({ '11': 1500, '22': 700 });
  });

  it('restores unsent cumulative time without counting the interval between page loads', () => {
    const f = fixture();
    const first = new LearningStudyTimer(session, f.storage, f.now);
    first.update(session, true);
    f.advance(800);
    first.update(session, false);
    f.advance(86400000);
    const restored = new LearningStudyTimer(session, f.storage, f.now);
    expect(restored.current()).toBe(1100);
    restored.update(session, true);
    f.advance(200);
    expect(restored.current()).toBe(1300);
    restored.acknowledge(11, 1300);
    expect(f.values.has(studyTimeKey(session))).toBe(false);
  });

  it('takes the maximum of server and local time and isolates users and batches', () => {
    const f = fixture();
    f.values.set(studyTimeKey(session), JSON.stringify({ '11': 900, '22': -5, '99': 9999 }));
    const timer = new LearningStudyTimer(session, f.storage, f.now);
    expect(timer.current()).toBe(900);
    timer.update({ ...session, wordActiveTimeMs: { '11': 1400 } }, false);
    expect(timer.current()).toBe(1400);
    expect(timer.hasPending()).toBe(false);
    expect(f.values.size).toBe(0);
    expect(studyTimeKey({ ...session, userId: 2 })).not.toBe(studyTimeKey(session));
    expect(studyTimeKey({ ...session, id: 'other' })).not.toBe(studyTimeKey(session));
  });
});
