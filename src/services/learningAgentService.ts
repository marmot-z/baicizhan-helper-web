import type { ClozeCommand } from './learningStudy';
import type { UserBookBasicInfo } from '../types';
import { ApiError, ApiService } from './api';
import { accountSession } from './accountSession';
import { useAuthStore } from '../stores/authStore';
import { useSettingsStore } from '../stores/settingsStore';
import { readSse } from './sse';
import { isRecord, isPreparedWord, isTopicIds } from './learningPreparation';
import type {
  LearningPreparationResult,
  LearningPreparationUpdate,
  LearningWordPreparationCommand,
  PreparedLearningWord,
} from './learningPreparation';
import { isStudySession } from './learningStudy';
import type { GradeCommand, LearningStudySession, StudyCommand, StudySessionEnvelope } from './learningStudy';
import { isStudySummary, isSummaryHistory } from './learningSummary';
import type { StudySummary, SummaryHistory, SummaryPart } from './learningSummary';
import { isAgentStudySync } from './learningAgentSync';
import type { AgentStudySync } from './learningAgentSync';
import { isProgressImportJob } from './learningAgentProgressImport';
import type { ProgressImportBook, ProgressImportJob } from './learningAgentProgressImport';

export interface LearningAgentProfile {
  bookId: number;
  bookIntroduction: string | null;
  learningRoute: string | null;
  wordOrder: number[] | null;
  bookRevision: number;
  dailyNew: number;
  dailyReview: number;
  learnedCount: number;
  studySession: { id: string; status: 'preparing' | 'learning'; completed: number; total: number } | null;
  book: Pick<UserBookBasicInfo, 'id' | 'name' | 'img' | 'total_words_count'> | null;
}

export interface LearningAgentAccess {
  allowed: boolean;
  expiresAt: string | null;
}

const profilePath = '/agent/profile';

function isPreparationProgress(value: Record<string, unknown>): boolean {
  return (
    ['loading_details', 'generating', 'saving'].includes(String(value.stage)) &&
    Number.isSafeInteger(value.completed) &&
    Number.isSafeInteger(value.total) &&
    Number(value.completed) >= 0 &&
    Number(value.total) >= Number(value.completed)
  );
}

async function streamAgent<T>(
  endpoint: string,
  profile: Pick<LearningAgentProfile, 'bookId' | 'bookRevision'>,
  signal: AbortSignal,
  onEvent: (event: string, value: Record<string, unknown>) => T | undefined,
  body: unknown = { bookId: profile.bookId, bookRevision: profile.bookRevision }
): Promise<T> {
  signal.throwIfAborted();
  if (accountSession.isSwitching()) throw new Error('账号正在切换');
  const version = accountSession.getVersion();
  const token = useAuthStore.getState().token;
  const controller = new AbortController();
  const requestSignal = AbortSignal.any([signal, controller.signal]);
  const finish = accountSession.trackRequest();
  const unsubscribe = useAuthStore.subscribe((state) => {
    if (state.token !== token || state.isSwitchingAccount || accountSession.getVersion() !== version) controller.abort();
  });
  const assertCurrent = () => {
    requestSignal.throwIfAborted();
    accountSession.assertCurrent(version);
  };
  try {
    const response = await fetch(`${profilePath}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { access_token: token } : {}) },
      body: JSON.stringify(body),
      signal: requestSignal,
    });
    assertCurrent();
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      throw new ApiError(response.status, isRecord(body) && typeof body.message === 'string' ? body.message : '学习请求失败，请重试');
    }
    if (!response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('服务器未返回流式响应，请重试');
    let result: T | undefined;
    await readSse(
      response,
      (event, data) => {
        assertCurrent();
        const value: unknown = JSON.parse(data);
        if (!isRecord(value)) throw new Error('学习响应格式异常，请重试');
        if (event === 'error') {
          throw new ApiError(
            typeof value.code === 'number' ? value.code : 500,
            typeof value.message === 'string' ? value.message : '学习请求失败，请重试'
          );
        }
        result = onEvent(event, value);
        if (result !== undefined) return false;
      },
      requestSignal
    );
    assertCurrent();
    if (result === undefined) throw new Error('连接已中断，学习任务尚未完成，请重试');
    return result;
  } catch (error) {
    assertCurrent();
    if (error instanceof ApiError && error.code === 401 && token && useAuthStore.getState().token === token) {
      void useAuthStore.getState().logout();
      window.location.href = '/page/login';
    }
    throw error;
  } finally {
    controller.abort();
    unsubscribe();
    finish();
  }
}

export const learningAgentService = {
  async getProgressImport(book: ProgressImportBook, signal: AbortSignal): Promise<ProgressImportJob> {
    signal.throwIfAborted();
    const version = accountSession.getVersion();
    const query = new URLSearchParams({ bookId: String(book.bookId), bookRevision: String(book.bookRevision) });
    const { data } = await ApiService.get<unknown>(`${profilePath}/import-baicizhan-progress?${query}`, { baseURL: '/', signal });
    signal.throwIfAborted();
    accountSession.assertCurrent(version);
    if (!isProgressImportJob(data) || data.bookId !== book.bookId || data.bookRevision !== book.bookRevision) {
      throw new Error('百词斩进度同步状态格式异常，请重试');
    }
    return data;
  },

  async startProgressImport(book: ProgressImportBook, signal: AbortSignal): Promise<ProgressImportJob> {
    signal.throwIfAborted();
    const version = accountSession.getVersion();
    const { data } = await ApiService.post<unknown>(`${profilePath}/import-baicizhan-progress`, {
      bookId: book.bookId, bookRevision: book.bookRevision,
    }, { baseURL: '/', signal });
    signal.throwIfAborted();
    accountSession.assertCurrent(version);
    if (!isProgressImportJob(data) || data.bookId !== book.bookId || data.bookRevision !== book.bookRevision || data.status === 'idle') {
      throw new Error('百词斩进度同步状态格式异常，请重试');
    }
    return data;
  },

  async getStudySync(sessionId: string, signal: AbortSignal): Promise<AgentStudySync> {
    signal.throwIfAborted();
    const version = accountSession.getVersion();
    const { data } = await ApiService.get<unknown>(`${profilePath}/study-summaries/${encodeURIComponent(sessionId)}/sync`, { baseURL: '/', signal });
    signal.throwIfAborted();
    accountSession.assertCurrent(version);
    if (!isAgentStudySync(data) || data.sessionId !== sessionId) throw new Error('学习同步状态格式异常，请重试');
    return data;
  },

  async startStudySync(
    sessionId: string, signal: AbortSignal, retryUncertain = false, trigger: 'automatic' | 'manual' = 'manual'
  ): Promise<AgentStudySync> {
    signal.throwIfAborted();
    const version = accountSession.getVersion();
    const { data } = await ApiService.post<unknown>(`${profilePath}/study-summaries/${encodeURIComponent(sessionId)}/sync`, { retryUncertain, trigger }, { baseURL: '/', signal });
    signal.throwIfAborted();
    accountSession.assertCurrent(version);
    if (!isAgentStudySync(data) || data.sessionId !== sessionId) throw new Error('学习同步状态格式异常，请重试');
    return data;
  },

  async getAccess(signal: AbortSignal): Promise<LearningAgentAccess> {
    const { data } = await ApiService.get<LearningAgentAccess>('/agent/access', { baseURL: '/', signal });
    if (!isRecord(data) || typeof data.allowed !== 'boolean' ||
      (data.expiresAt !== null && (typeof data.expiresAt !== 'string' || !Number.isFinite(Date.parse(data.expiresAt)))) ||
      (data.allowed && data.expiresAt === null)) {
      throw new Error('会员权限响应无效，请重试');
    }
    return { allowed: data.allowed, expiresAt: data.expiresAt };
  },

  async getStudySummary(sessionId: string, signal: AbortSignal): Promise<StudySummary> {
    const { data } = await ApiService.get<unknown>(`${profilePath}/study-summaries/${encodeURIComponent(sessionId)}`, { baseURL: '/', signal });
    if (!isStudySummary(data) || data.sessionId !== sessionId) throw new Error('学习小结格式异常，请重试');
    return data;
  },

  async getStudySummaryHistory(bookId: number, cursor: string | null, signal: AbortSignal): Promise<SummaryHistory> {
    const query = new URLSearchParams({ bookId: String(bookId) });
    if (cursor) query.set('cursor', cursor);
    const { data } = await ApiService.get<unknown>(`${profilePath}/study-summaries?${query}`, { baseURL: '/', signal });
    if (!isSummaryHistory(data) || data.items.some((item) => item.bookId !== bookId) || (cursor !== null && data.nextCursor === cursor)) {
      throw new Error('学习小结列表格式异常，请重试');
    }
    return data;
  },

  generateStudySummary(
    sessionId: string, signal: AbortSignal, onProgress: (summary: StudySummary) => void, part?: SummaryPart,
  ): Promise<StudySummary> {
    const activeParts = new Set<SummaryPart>();

    return streamAgent(
      `study-summaries/${encodeURIComponent(sessionId)}/generate`,
      { bookId: 0, bookRevision: 0 },
      signal,
      (event, value) => {
        if (event !== 'progress' && event !== 'done') {
          return;
        }

        if (!isStudySummary(value.summary) || value.summary.sessionId !== sessionId) {
          throw new Error('学习小结格式异常，请重试');
        }

        const summary = value.summary;
        const parts: SummaryPart[] = ['assessment', 'suggestions'];

        for (const current of parts) {
          if (summary[current].status === 'generating') {
            activeParts.add(current);
          }
        }

        if (event === 'done') {
          const targets = part ? [part] : [...activeParts];

          if (targets.some((target) => summary[target].status === 'generating' || summary[target].status === 'idle')) {
            throw new Error('学习小结尚未生成完成，请重试');
          }

          return summary;
        }

        onProgress(summary);
      },
      part ? { part } : {},
    );
  },

  async getOptionMeaning(session: LearningStudySession, topicId: number, signal: AbortSignal): Promise<string> {
    const word = session.words[session.currentIndex];
    if (!word || !session.listening?.options.some((option) => option.topicId === topicId)) return '';
    const { word_level_id, tag_id } = word.details.topicKey;
    const query = new URLSearchParams({
      bookId: String(word_level_id),
      tagId: String(tag_id),
      channel: 'STUDY',
      withDict: 'true',
      withMedia: 'false',
      withSimilarWords: 'false',
    });
    const { data } = await ApiService.get<unknown>(`/word/${topicId}?${query}`, { signal });
    if (
      !isRecord(data) ||
      !isRecord(data.dict) ||
      !isRecord(data.dict.word_basic_info) ||
      data.dict.word_basic_info.topic_id !== topicId ||
      !Array.isArray(data.dict.chn_means)
    )
      return '';
    return data.dict.chn_means
      .flatMap((item) => (isRecord(item) && typeof item.mean === 'string' && item.mean.trim() ? [item.mean.trim()] : []))
      .join('；');
  },
  async getStudySession(signal: AbortSignal): Promise<StudySessionEnvelope> {
    const { data } = await ApiService.get<unknown>(`${profilePath}/study-session`, { baseURL: '/', signal });
    if (!isRecord(data) || !Number.isSafeInteger(data.bookRevision) || (data.session !== null && !isStudySession(data.session))) {
      throw new Error('学习进度格式异常，请重试');
    }
    return data as unknown as StudySessionEnvelope;
  },

  async studyAction(command: StudyCommand, signal: AbortSignal): Promise<LearningStudySession> {
    const { data } = await ApiService.post<unknown>(`${profilePath}/study-session/actions`, {
      ...command, autoSyncToBaicizhan: useSettingsStore.getState().agentAutoSyncToBaicizhan,
    }, { baseURL: '/', signal });
    if (!isStudySession(data) || data.id !== command.sessionId) throw new Error('学习进度格式异常，请重试');
    return data;
  },

  gradeTranslation(
    command: GradeCommand,
    signal: AbortSignal,
    onProgress: (session: LearningStudySession) => void
  ): Promise<LearningStudySession> {
    return streamAgent(
      'study-session/grade-translation',
      { bookId: 0, bookRevision: command.bookRevision },
      signal,
      (event, value) => {
        if (event !== 'progress' && event !== 'done') return;
        if (!isStudySession(value.session) || value.session.id !== command.sessionId) throw new Error('批改结果格式异常，请重试');
        if (event === 'done') return value.session;
        onProgress(value.session);
      },
      command
    );
  },

  gradeCloze(
    command: ClozeCommand,
    signal: AbortSignal,
    onProgress: (session: LearningStudySession) => void
  ): Promise<LearningStudySession> {
    return streamAgent(
      'study-session/grade-cloze',
      { bookId: 0, bookRevision: command.bookRevision },
      signal,
      (event, value) => {
        if (event !== 'progress' && event !== 'done') return;
        if (!isStudySession(value.session) || value.session.id !== command.sessionId) throw new Error('批改结果格式异常，请重试');
        if (event === 'done') return value.session;
        onProgress(value.session);
      },
      command
    );
  },

  async getProfile(signal: AbortSignal): Promise<LearningAgentProfile | null> {
    const { data } = await ApiService.get<LearningAgentProfile | null>(profilePath, { baseURL: '/', signal });
    return data;
  },

  async selectBook(bookId: number): Promise<LearningAgentProfile> {
    const { data } = await ApiService.put<LearningAgentProfile>(`${profilePath}/book`, { bookId }, { baseURL: '/' });
    return data;
  },

  async savePlan(plan: { dailyNew: number; dailyReview: number }): Promise<LearningAgentProfile> {
    const { data } = await ApiService.put<LearningAgentProfile>(`${profilePath}/plan`, plan, { baseURL: '/' });
    return data;
  },

  prepareWords(
    profile: Pick<LearningAgentProfile, 'bookId' | 'bookRevision'>,
    signal: AbortSignal,
    onUpdate: (event: LearningPreparationUpdate) => void
  ): Promise<LearningPreparationResult> {
    let selected: number[] | null = null;
    const ready = new Set<number>();
    const failed = new Set<number>();
    return streamAgent('prepare-words', profile, signal, (event, value) => {
      if (event === 'selected') {
        if (selected || !isTopicIds(value.topicIds)) throw new Error('选词结果格式异常，请重试');
        selected = value.topicIds;
        onUpdate({ type: 'selected', topicIds: selected });
      } else if (event === 'word_ready') {
        if (!isPreparedWord(value.word) || !selected?.includes(value.word.topicId)) throw new Error('单词内容格式异常，请重试');
        ready.add(value.word.topicId);
        failed.delete(value.word.topicId);
        onUpdate({ type: 'word_ready', word: value.word });
      } else if (event === 'word_error') {
        if (!selected?.includes(Number(value.topicId)) || typeof value.message !== 'string')
          throw new Error('单词错误信息格式异常，请重试');
        if (!ready.has(Number(value.topicId))) failed.add(Number(value.topicId));
        onUpdate({ type: 'word_error', topicId: Number(value.topicId), message: value.message });
      } else if (event === 'progress') {
        if (!isPreparationProgress(value)) throw new Error('准备进度格式异常，请重试');
        onUpdate(value as unknown as LearningPreparationUpdate);
      } else if (event === 'done') {
        if (
          !selected ||
          !(selected.length ? typeof value.sessionId === 'string' && value.sessionId.length > 0 : value.sessionId === null) ||
          !isTopicIds(value.topicIds) ||
          JSON.stringify(value.topicIds) !== JSON.stringify(selected) ||
          !Number.isSafeInteger(value.succeeded) ||
          value.succeeded !== ready.size ||
          !Number.isSafeInteger(value.failed) ||
          value.failed !== failed.size ||
          selected.slice(0, ready.size).some((topicId) => !ready.has(topicId)) ||
          value.complete !== (ready.size === selected.length) ||
          typeof value.readyToStudy !== 'boolean' ||
          (value.readyToStudy && !ready.size)
        )
          throw new Error('准备结果格式异常，请重试');
        return {
          sessionId: value.sessionId as string | null,
          topicIds: selected,
          succeeded: ready.size,
          failed: failed.size,
          complete: ready.size === selected.length,
          readyToStudy: value.readyToStudy,
        };
      }
    });
  },

  prepareWord(
    command: LearningWordPreparationCommand,
    signal: AbortSignal,
    onUpdate?: (event: LearningPreparationUpdate) => void
  ): Promise<PreparedLearningWord> {
    return streamAgent(
      'study-session/prepare-word',
      { bookId: 0, bookRevision: command.bookRevision },
      signal,
      (event, value) => {
        if (event === 'progress') {
          if (!isPreparationProgress(value)) throw new Error('准备进度格式异常，请重试');
          onUpdate?.(value as unknown as LearningPreparationUpdate);
        } else if (event === 'word_ready' || event === 'done') {
          if (
            !isPreparedWord(value.word) ||
            value.word.topicId !== command.topicId ||
            (event === 'done' && value.sessionId !== command.sessionId)
          )
            throw new Error('单词准备结果格式异常，请重试');
          if (event === 'done') return value.word;
          onUpdate?.({ type: 'word_ready', word: value.word });
        }
      },
      command
    );
  },
};
