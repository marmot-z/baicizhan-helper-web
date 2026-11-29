import { ApiError } from './api';
import { learningAgentService } from './learningAgentService';
import { draftKey, restoreStudyDraft } from './learningStudy';
import type {
  GradeCommand,
  LearningStudySession,
  StudyActionPayload,
  StudyCommand,
  StudyDraft,
  StudySessionEnvelope,
} from './learningStudy';

export interface StudyViewState {
  listeningRound: number;
  listeningFeedback: { topicId: number; chinese: string } | null;
  spellingRound: number;
  spellingFeedback: { hinted: boolean } | null;
  session: LearningStudySession;
  spelling: string;
  translations: Record<string, string>;
  busy: boolean;
  saving: boolean;
  dirty: boolean;
  error: string;
  conflict: boolean;
  retryRequired: boolean;
}
type StudyApi = Pick<typeof learningAgentService, 'studyAction' | 'gradeTranslation' | 'getStudySession'> &
  Partial<Pick<typeof learningAgentService, 'getOptionMeaning'>>;

export class LearningStudyController {
  private view: StudyViewState;
  private readonly abort = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saves: Promise<void> = Promise.resolve();
  private edits = 0;
  private pendingSave: { command: StudyCommand; edits: number } | null = null;
  private pendingAction: StudyCommand | null = null;
  private disposed = false;
  private readonly envelope: StudySessionEnvelope & { session: LearningStudySession };
  private readonly onChange: (view: StudyViewState) => void;
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  private readonly api: StudyApi;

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
    let raw: string | null = null;
    try {
      raw = storage.getItem(draftKey(session));
    } catch {
      /* Remote saving remains available. */
    }
    const draft = restoreStudyDraft(session, raw);
    this.view = {
      listeningRound: 0,
      listeningFeedback: null,
      spellingRound: 0,
      spellingFeedback: null,
      session,
      spelling: draft?.spelling ?? session.spelling,
      translations: draft?.translations ?? session.translations,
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
  }

  snapshot(): StudyViewState {
    return this.view;
  }

  private publish(patch: Partial<StudyViewState>): void {
    if (this.disposed) return;
    this.view = { ...this.view, ...patch };
    this.onChange(this.view);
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
    };
  }

  edit(patch: { spelling?: string; translations?: Record<string, string> }): void {
    if (this.view.busy || this.view.conflict) return;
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
              command: { ...this.context(), type: 'save_draft', spelling: this.view.spelling, translations: this.view.translations },
              edits: this.edits,
            };
          }
          const pending = this.pendingSave;
          this.journal();
          this.publish({ saving: true });
          try {
            const session = await this.api.studyAction(pending.command, this.abort.signal);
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
    if (this.view.busy || this.view.conflict) return;
    this.publish({ busy: true, error: '', retryRequired: false });
    try {
      await this.flush();
      const command = this.pendingAction ?? { ...this.context(), ...payload };
      this.pendingAction = command;
      const hinted = this.view.session.spellingHint;
      const session = await this.api.studyAction(command, this.abort.signal);
      this.pendingAction = null;
      if (command.type === 'spell' && session.stage === 'spelling' && session.lastAnswer === 'incorrect') {
        this.publish({ session, spelling: command.answer, spellingFeedback: { hinted }, dirty: false });
        await this.feedbackDelay(800);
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

  async grade(): Promise<void> {
    if (this.view.busy || this.view.conflict) return;
    this.publish({ busy: true, error: '', retryRequired: false });
    let submitted = false;
    try {
      await this.flush();
      const command: GradeCommand = { ...this.context(), answers: this.view.translations };
      submitted = true;
      const session = await this.api.gradeTranslation(command, this.abort.signal, (progress) => this.publish({ session: progress }));
      this.publish({ session, translations: session.translations, spelling: session.spelling, dirty: false });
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
            dirty: false,
            ...(latest.session.stage === 'feedback' ? { error: '', retryRequired: false, conflict: false } : {}),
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
    else this.publish({ error: '', retryRequired: false });
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.disposed = true;
    this.abort.abort();
  }
}
