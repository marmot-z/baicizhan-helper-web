import { ApiError } from './api';
import { learningAgentService } from './learningAgentService';
import { draftKey, restoreStudyDraft } from './learningStudy';
import { LearningStudyTimer } from './learningStudyTimer';
import type { PreparedLearningWord, ClozeAnswers } from './learningPreparation';
import type {
  GradeCommand,
  LearningStudySession,
  StudyActionPayload,
  StudyCommand,
  StudyDraft,
  StudySessionEnvelope,
} from './learningStudy';

export interface StudyViewState {
  wordResources: Record<number, { status: 'loading' | 'ready' | 'error'; error?: string }>;
  listeningRound: number;
  listeningFeedback: { topicId: number; chinese: string } | null;
  spellingRound: number;
  spellingFeedback: { hinted: boolean } | null;
  session: LearningStudySession;
  spelling: string;
  translations: Record<string, string>;
  clozeAnswers: ClozeAnswers;
  busy: boolean;
  saving: boolean;
  dirty: boolean;
  error: string;
  conflict: boolean;
  retryRequired: boolean;
}
type StudyApi = Pick<typeof learningAgentService, 'studyAction' | 'gradeTranslation' | 'getStudySession'> &
  Partial<Pick<typeof learningAgentService, 'getOptionMeaning' | 'prepareWord' | 'gradeCloze'>>;

export class LearningStudyController {
  private view: StudyViewState;
  private readonly abort = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saves: Promise<void> = Promise.resolve();
  private edits = 0;
  private pendingSave: { command: StudyCommand; edits: number } | null = null;
  private pendingAction: StudyCommand | null = null;
  private disposed = false;
  private readonly preparedWords = new Map<number, PreparedLearningWord>();
  private readonly wordRequests = new Map<number, Promise<void>>();
  private resourceWorkScheduled = false;
  private resourceRecovery: Promise<void> | null = null;
  private readonly envelope: StudySessionEnvelope & { session: LearningStudySession };
  private readonly onChange: (view: StudyViewState) => void;
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  private readonly api: StudyApi;
  private readonly activeTime: LearningStudyTimer;
  private visible = false;

  constructor(
    envelope: StudySessionEnvelope & { session: LearningStudySession },
    onChange: (view: StudyViewState) => void,
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
    api: StudyApi = learningAgentService
  ) {
    this.envelope = envelope;
    this.onChange = onChange;
    this.storage = storage;
    this.api = api;
    const session = envelope.session;
    this.activeTime = new LearningStudyTimer(session, storage);
    for (const word of session.words) this.preparedWords.set(word.topicId, word);
    let raw: string | null = null;
    try {
      raw = storage.getItem(draftKey(session));
    } catch {
      /* Remote saving remains available. */
    }
    const draft = restoreStudyDraft(session, raw);
    this.view = {
      wordResources: Object.fromEntries(session.words.map((word) => [word.topicId, { status: 'ready' as const }])),
      listeningRound: 0,
      listeningFeedback: null,
      spellingRound: 0,
      spellingFeedback: null,
      session,
      spelling: draft?.spelling ?? session.spelling,
      translations: draft?.translations ?? session.translations,
      clozeAnswers: draft?.clozeAnswers ?? session.clozeAnswers ?? {},
      busy: false,
      saving: false,
      dirty: Boolean(draft),
      error: raw && !draft ? '本地草稿与当前进度不同，已加载服务端进度。' : '',
      conflict: false,
      retryRequired: false,
    };
    if (draft)
      this.timer = setTimeout(() => {
        void this.flush().catch(() => undefined);
      }, 1000);
    this.scheduleResources();
  }

  snapshot(): StudyViewState {
    return this.view;
  }

  private publish(patch: Partial<StudyViewState>): void {
    if (this.disposed) return;
    if (patch.session) patch = { ...patch, session: this.mergeResources(patch.session) };
    this.view = { ...this.view, ...patch };
    this.updateActiveTime();
    this.onChange(this.view);
    this.scheduleResources();
  }

  private updateActiveTime(): void {
    const { session, busy, saving, conflict, retryRequired } = this.view;
    this.activeTime.update(session, this.visible && !busy && !saving && !conflict && !retryRequired && !session.grading &&
      session.status === 'learning' && Boolean(session.words[session.currentIndex]));
  }

  setVisible(visible: boolean): void {
    if (this.disposed) return;
    this.visible = visible;
    this.updateActiveTime();
  }

  checkpointTime(): void {
    this.activeTime.checkpoint();
  }

  private mergeResources(incoming: LearningStudySession): LearningStudySession {
    for (const word of incoming.words) {
      if (!this.preparedWords.has(word.topicId)) this.preparedWords.set(word.topicId, word);
    }
    const session = incoming.revision < this.view.session.revision ? this.view.session : incoming;
    const words: PreparedLearningWord[] = [];
    for (const topicId of session.topicIds) {
      // A waiting word is activated by the server, including its exercise state.
      if (session.status === 'preparing' && words.length >= session.currentIndex) break;
      const word = this.preparedWords.get(topicId);
      if (!word) break;
      words.push(word);
    }
    return { ...session, words };
  }

  private scheduleResources(): void {
    if (this.disposed || this.resourceWorkScheduled || !this.api.prepareWord) return;
    this.resourceWorkScheduled = true;
    // Cancelled StrictMode setups must not send preparation requests.
    void Promise.resolve().then(() => {
      this.resourceWorkScheduled = false;
      if (this.disposed || this.view.conflict) return;
      const { session } = this.view;
      if (session.status === 'completed') return;
      const index = session.currentIndex + (session.status === 'learning' ? 1 : 0);
      const topicId = session.topicIds[index];
      if (topicId === undefined || this.view.wordResources[topicId]?.status === 'error') return;
      void this.loadWord(topicId);
    });
  }

  private setWordResource(topicId: number, state: StudyViewState['wordResources'][number]): void {
    this.publish({ wordResources: { ...this.view.wordResources, [topicId]: state } });
  }

  private loadWord(topicId: number): Promise<void> {
    const pending = this.wordRequests.get(topicId);
    if (pending) return pending;
    if (this.preparedWords.has(topicId)) return this.recoverWaitingWord();
    if (!this.api.prepareWord || this.disposed) return Promise.resolve();
    const command = { sessionId: this.view.session.id, bookRevision: this.envelope.bookRevision, topicId };
    this.setWordResource(topicId, { status: 'loading' });
    const request = this.api
      .prepareWord(command, this.abort.signal)
      .then((word) => {
        if (this.disposed) return;
        this.preparedWords.set(topicId, word);
        this.publish({
          session: this.view.session,
          wordResources: { ...this.view.wordResources, [topicId]: { status: 'ready' } },
        });
      })
      .catch((error: unknown) => {
        if (!this.disposed) {
          this.setWordResource(topicId, { status: 'error', error: error instanceof Error ? error.message : '学习资源加载失败，请重试' });
        }
      })
      .finally(() => {
        this.wordRequests.delete(topicId);
        this.scheduleResources();
      });
    this.wordRequests.set(topicId, request);
    return request;
  }

  private recoverWaitingWord(): Promise<void> {
    if (this.resourceRecovery) return this.resourceRecovery;
    const { session, busy, saving, dirty } = this.view;
    if (session.status !== 'preparing' || busy || saving || dirty || this.pendingAction || this.pendingSave || this.disposed) {
      return Promise.resolve();
    }
    const topicId = session.topicIds[session.currentIndex];
    if (topicId === undefined || !this.preparedWords.has(topicId)) return Promise.resolve();
    const recovery = this.api
      .getStudySession(this.abort.signal)
      .then((latest) => {
        if (this.disposed) return;
        if (latest.bookRevision !== this.envelope.bookRevision || latest.session?.id !== session.id) {
          throw new Error('学习批次已变化，请重新加载进度');
        }
        if (latest.session.status === 'preparing' || latest.session.revision < session.revision) {
          throw new Error('学习资源尚未就绪，请重试加载');
        }
        const restored = this.mergeResources(latest.session);
        this.publish({
          session: restored,
          spelling: restored.spelling,
          translations: restored.translations,
          clozeAnswers: restored.clozeAnswers ?? {},
          wordResources: { ...this.view.wordResources, [topicId]: { status: 'ready' } },
        });
      })
      .catch((error: unknown) => {
        if (!this.disposed) {
          this.setWordResource(topicId, { status: 'error', error: error instanceof Error ? error.message : '学习进度恢复失败，请重试' });
        }
      })
      .finally(() => {
        this.resourceRecovery = null;
      });
    this.resourceRecovery = recovery;
    return recovery;
  }

  async retryWord(): Promise<void> {
    if (this.disposed || this.view.session.status !== 'preparing') return;
    const topicId = this.view.session.topicIds[this.view.session.currentIndex];
    if (topicId === undefined) return;
    this.setWordResource(topicId, { status: 'loading' });
    await this.loadWord(topicId);
  }

  private journal(): void {
    const session = this.view.session;
    const draft: StudyDraft = {
      sessionId: session.id,
      revision: session.revision,
      currentIndex: session.currentIndex,
      stage: session.stage,
      spelling: this.view.spelling,
      translations: this.view.translations,
      clozeAnswers: this.view.clozeAnswers,
      pendingActionId: this.pendingSave?.command.actionId,
    };
    try {
      this.storage.setItem(draftKey(session), JSON.stringify(draft));
    } catch {
      /* Keep the in-memory draft for immediate upload. */
    }
  }

  private context() {
    return {
      sessionId: this.view.session.id,
      bookRevision: this.envelope.bookRevision,
      expectedRevision: this.view.session.revision,
      actionId: crypto.randomUUID(),
      activeTimeMs: this.activeTime.current(),
    };
  }

  edit(patch: { spelling?: string; translations?: Record<string, string>; clozeAnswers?: ClozeAnswers }): void {
    if (this.view.busy || this.view.conflict || this.view.session.status !== 'learning') return;
    this.edits++;
    this.publish({ ...patch, dirty: true });
    this.journal();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch(() => undefined);
    }, 1000);
  }

  private failure(error: unknown): void {
    this.publish({
      error: error instanceof Error ? error.message : '学习进度保存失败，请重试',
      conflict: error instanceof ApiError && error.code === 409,
      retryRequired: true,
    });
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.saves = this.saves
      .catch(() => undefined)
      .then(async () => {
        while ((this.view.dirty || this.pendingSave) && !this.disposed) {
          if (!this.pendingSave) {
            this.pendingSave = {
              command: { ...this.context(), type: 'save_draft', spelling: this.view.spelling, translations: this.view.translations, clozeAnswers: this.view.clozeAnswers },
              edits: this.edits,
            };
          }
          const pending = this.pendingSave;
          this.journal();
          this.publish({ saving: true });
          try {
            const topicId = this.view.session.topicIds[this.view.session.currentIndex];
            const session = this.mergeResources(await this.api.studyAction(pending.command, this.abort.signal));
            this.activeTime.acknowledge(topicId, pending.command.activeTimeMs);
            this.pendingSave = null;
            const dirty = this.edits !== pending.edits;
            this.publish({ session, dirty, error: '', saving: false, retryRequired: false });
            if (dirty) this.journal();
            else {
              try {
                this.storage.removeItem(draftKey(session));
              } catch {
                /* No saved draft to clear. */
              }
            }
          } catch (error) {
            this.publish({ saving: false });
            this.failure(error);
            throw error;
          }
        }
      });
    return this.saves;
  }

  private feedbackDelay(duration: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.abort.signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, duration);
      if (this.abort.signal.aborted) finish();
      else this.abort.signal.addEventListener('abort', finish, { once: true });
    });
  }

  async act(payload: StudyActionPayload): Promise<void> {
    if (this.view.busy || this.view.conflict || this.view.session.status !== 'learning') return;
    this.publish({ busy: true, error: '', retryRequired: false });
    try {
      await this.flush();
      const command = this.pendingAction ?? { ...this.context(), ...payload };
      this.pendingAction = command;
      const hinted = this.view.session.spellingHint;
      const topicId = this.view.session.topicIds[this.view.session.currentIndex];
      const session = this.mergeResources(await this.api.studyAction(command, this.abort.signal));
      this.activeTime.acknowledge(topicId, command.activeTimeMs);
      this.pendingAction = null;
      if (command.type === 'spell' && session.stage === 'spelling' && session.lastAnswer === 'incorrect') {
        this.publish({ session, spelling: command.answer, spellingFeedback: { hinted }, dirty: false });
        await this.feedbackDelay(3000);
      }
      if (command.type === 'listen' && session.stage === 'listening' && session.lastAnswer === 'incorrect') {
        const option = session.listening?.options.find((item) => item.topicId === command.topicId);
        this.publish({ session, listeningFeedback: { topicId: command.topicId, chinese: option?.chinese ?? '加载释义…' } });
        const lookup = new AbortController();
        if (option?.chinese === undefined && this.api.getOptionMeaning) {
          void this.api
            .getOptionMeaning(session, command.topicId, AbortSignal.any([this.abort.signal, lookup.signal]))
            .catch(() => '')
            .then((meaning) => {
              if (
                !lookup.signal.aborted &&
                this.view.session.revision === session.revision &&
                this.view.listeningFeedback?.topicId === command.topicId
              ) {
                this.publish({ listeningFeedback: { topicId: command.topicId, chinese: meaning || '暂无释义' } });
              }
            });
        }
        await this.feedbackDelay(2000);
        lookup.abort();
      }
      const listeningRound = this.view.listeningRound + (command.type === 'listen' && session.stage === 'listening' ? 1 : 0);
      const spellingRound = this.view.spellingRound + (command.type === 'spell' && session.stage === 'spelling' ? 1 : 0);
      this.publish({
        session,
        spelling: session.spelling,
        translations: session.translations,
        clozeAnswers: session.clozeAnswers ?? {},
        dirty: false,
        error: '',
        spellingRound,
        spellingFeedback: null,
        listeningFeedback: null,
        listeningRound,
      });
      try {
        this.storage.removeItem(draftKey(session));
      } catch {
        /* No saved draft to clear. */
      }
    } catch (error) {
      this.failure(error);
    } finally {
      this.publish({ busy: false });
    }
  }

  async grade(kind: 'translation' | 'cloze' = 'translation'): Promise<void> {
    if (this.view.busy || this.view.conflict || this.view.session.status !== 'learning') return;
    this.publish({ busy: true, error: '', retryRequired: false });
    let submitted = false;
    try {
      await this.flush();
      const context = this.context();
      const topicId = this.view.session.topicIds[this.view.session.currentIndex];
      submitted = true;
      const progress = (session: LearningStudySession) => this.publish({ session });
      let result: LearningStudySession;
      if (kind === 'cloze') {
        if (!this.api.gradeCloze) throw new Error('填空批改暂不可用');
        result = await this.api.gradeCloze({ ...context, type: 'grade_cloze', answers: this.view.clozeAnswers }, this.abort.signal, progress);
      } else {
        const command: GradeCommand = { ...context, answers: this.view.translations };
        result = await this.api.gradeTranslation(command, this.abort.signal, progress);
      }
      const session = this.mergeResources(result);
      this.activeTime.acknowledge(topicId, context.activeTimeMs);
      this.publish({ session, translations: session.translations, clozeAnswers: session.clozeAnswers ?? {}, spelling: session.spelling, dirty: false });
    } catch (error) {
      this.failure(error);
      if (!submitted) return;
      // Recover the version even when the response was lost after committing feedback.
      try {
        const latest = await this.api.getStudySession(this.abort.signal);
        if (latest.session?.id === this.view.session.id) {
          this.publish({
            session: latest.session,
            translations: latest.session.translations,
            clozeAnswers: latest.session.clozeAnswers ?? {},
            dirty: false,
            ...(latest.session.stage === (kind === 'cloze' ? 'cloze_feedback' : 'feedback') ? { error: '', retryRequired: false, conflict: false } : {}),
          });
        }
      } catch {
        /* Keep the current answers and the original failure. */
      }
    } finally {
      this.publish({ busy: false });
    }
  }

  async retry(): Promise<void> {
    if (this.pendingAction) await this.act(this.pendingAction);
    else if (this.pendingSave || this.view.dirty) await this.flush().catch(() => undefined);
    else if (this.view.session.stage === 'translation') await this.grade();
    else if (this.view.session.stage === 'cloze') await this.grade('cloze');
    else this.publish({ error: '', retryRequired: false });
  }

  async flushForExit(): Promise<void> {
    this.setVisible(false);
    if (this.view.busy || this.view.session.grading) {
      this.publish({ error: '请等待当前操作完成后退出。' });
      throw new Error('请等待当前操作完成后退出。');
    }
    await this.flush();
    if (this.view.conflict || this.pendingAction) throw new Error('请先恢复当前学习进度再退出。');
    if (this.view.session.status === 'learning' && this.activeTime.hasPending()) {
      await this.act({ type: 'save_time' });
      if (this.view.retryRequired) throw new Error(this.view.error || '学习时长保存失败，请重试。');
    }
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.setVisible(false);
    this.activeTime.checkpoint();
    this.disposed = true;
    this.abort.abort();
  }
}
