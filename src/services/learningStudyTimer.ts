import type { LearningStudySession } from './learningStudy';

type TimerStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type TimedStudySession = Pick<LearningStudySession, 'userId' | 'bookId' | 'id' | 'topicIds' | 'currentIndex' | 'status' | 'wordActiveTimeMs'>;
const MAX_ACTIVE_TIME_MS = 2147483647;

export const studyTimeKey = (session: Pick<LearningStudySession, 'userId' | 'bookId' | 'id'>) =>
  `agent-study-time:${session.userId}:${session.bookId}:${session.id}`;

/** Per-word cumulative high watermarks survive refresh without counting time away. */
export class LearningStudyTimer {
  private readonly totals: Record<string, number> = {};
  private readonly acknowledged: Record<string, number> = {};
  private readonly storage: TimerStorage;
  private readonly key: string;
  private readonly now: () => number;
  private topicId: number | undefined;
  private running = false;
  private checkedAt: number;

  constructor(session: TimedStudySession, storage: TimerStorage, now: () => number = Date.now) {
    this.storage = storage;
    this.key = studyTimeKey(session);
    this.now = now;
    this.checkedAt = now();
    try {
      const restored: unknown = JSON.parse(storage.getItem(this.key) ?? '{}');
      if (typeof restored === 'object' && restored !== null && !Array.isArray(restored)) {
        for (const [id, value] of Object.entries(restored)) {
          if (session.topicIds.includes(Number(id)) && Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= MAX_ACTIVE_TIME_MS) {
            this.totals[id] = Number(value);
          }
        }
      }
    } catch {
      /* Server high watermarks remain usable when browser storage is unavailable. */
    }
    this.update(session, false);
  }

  private collect(): void {
    const now = this.now();
    if (this.running && this.topicId !== undefined) {
      this.totals[this.topicId] = Math.min(MAX_ACTIVE_TIME_MS,
        (this.totals[this.topicId] ?? 0) + Math.max(0, Math.floor(now - this.checkedAt)));
    }
    this.checkedAt = now;
  }

  update(session: TimedStudySession, running: boolean): void {
    this.collect();
    for (const [id, duration] of Object.entries(session.wordActiveTimeMs ?? {})) {
      this.acknowledged[id] = Math.max(this.acknowledged[id] ?? 0, duration);
      this.totals[id] = Math.max(this.totals[id] ?? 0, duration);
    }
    this.topicId = session.status === 'learning' ? session.topicIds[session.currentIndex] : undefined;
    this.running = running && this.topicId !== undefined;
    this.persist();
  }

  current(): number {
    this.collect();
    this.persist();

    return this.topicId === undefined ? 0 : this.totals[this.topicId] ?? 0;
  }

  hasPending(): boolean {
    const duration = this.current();

    return this.topicId !== undefined && duration > (this.acknowledged[this.topicId] ?? 0);
  }

  acknowledge(topicId: number | undefined, duration: number | undefined): void {
    if (topicId === undefined || duration === undefined) return;
    this.acknowledged[topicId] = Math.max(this.acknowledged[topicId] ?? 0, duration);
    this.persist();
  }

  checkpoint(): void {
    this.collect();
    this.persist();
  }

  private persist(): void {
    const pending = Object.fromEntries(Object.entries(this.totals).filter(([id, duration]) => duration > (this.acknowledged[id] ?? 0)));
    try {
      if (Object.keys(pending).length) this.storage.setItem(this.key, JSON.stringify(pending));
      else this.storage.removeItem(this.key);
    } catch {
      /* The next command still carries the in-memory cumulative duration. */
    }
  }
}
