import { Link, useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { faCheck, faCircleQuestion, faClockRotateLeft, faPencil, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { accountSession } from '../services/accountSession';
import { learningAgentService } from '../services/learningAgentService';
import type { LearningAgentProfile } from '../services/learningAgentService';
import { useAuthStore } from '../stores/authStore';
import { useSettingsStore } from '../stores/settingsStore';
import { limitLearningRouteSummary } from '../utils/learningRouteSummary';
import { useLearningAgentProgressImport } from '../hooks/useLearningAgentProgressImport';
import AgentSyncSettings from '../components/study/AgentSyncSettings';
import LearningAgentBookPicker from './LearningAgentBookPicker';
import LearningAgentPreparationDialog from './LearningAgentPreparationDialog';
import LearningAgentIntroductionDialog from './LearningAgentIntroductionDialog';
import styles from './LearningAgent.module.css';

const planFields = [
  { name: 'dailyNew', label: '每日新学', shortLabel: '新学' },
  { name: 'dailyReview', label: '每日复习', shortLabel: '复习' },
] as const;

export default function LearningAgent() {
  const accountVersion = useAuthStore(accountSession.getVersion);
  return <LearningAgentPage key={accountVersion} />;
}

function LearningAgentPage() {
  const navigate = useNavigate();
  const autoSync = useSettingsStore((state) => state.agentAutoSyncToBaicizhan);
  const setAutoSync = useSettingsStore((state) => state.setAgentAutoSyncToBaicizhan);
  const enterStudy = useCallback(() => navigate('/page/learning-agent/study'), [navigate]);
  const [profile, setProfile] = useState<LearningAgentProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [preparationOpen, setPreparationOpen] = useState(false);
  const [introductionOpen, setIntroductionOpen] = useState(false);
  const introductionAction = useRef<HTMLButtonElement>(null);
  const startAction = useRef<HTMLButtonElement>(null);
  const bookAction = useRef<HTMLButtonElement>(null);
  const plan = { dailyNew: profile?.dailyNew ?? 10, dailyReview: profile?.dailyReview ?? 5 };
  const [savingPlan, setSavingPlan] = useState(false);
  const [planError, setPlanError] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const book = profile?.book;
  const bookTitle = book?.name ?? (profile ? `词书 #${profile.bookId}` : '词书介绍');
  const bookId = profile?.bookId;
  const bookRevision = profile?.bookRevision;
  const refreshImportedProfile = useCallback(async (signal: AbortSignal) => {
    const updated = await learningAgentService.getProfile(signal);
    signal.throwIfAborted();
    if (!updated || updated.bookId !== bookId || updated.bookRevision !== bookRevision) {
      throw new Error('词书已变化，请重新加载');
    }
    setProfile(updated);
  }, [bookId, bookRevision]);
  const progressImport = useLearningAgentProgressImport(profile, refreshImportedProfile);

  useEffect(() => {
    const controller = new AbortController();

    void learningAgentService.getProfile(controller.signal).then((data) => {
      if (!controller.signal.aborted) {
        setProfile(data);
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setLoadError('学习档案加载失败，请重试。');
      }
    }).finally(() => {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    });

    return () => controller.abort();
  }, [loadAttempt]);

  function retryProfile() {
    setLoading(true);
    setLoadError('');
    setLoadAttempt((attempt) => attempt + 1);
  }

  function closeBookPicker() {
    setPickerOpen(false);
    window.requestAnimationFrame(() => bookAction.current?.focus());
  }

  function closePlanEditor() {
    setIsEditing(false);
    setPlanError('');
    window.requestAnimationFrame(() => editButton.current?.focus());
  }

  async function savePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingPlan) return;
    const fields = new FormData(event.currentTarget);
    const updatedPlan = { dailyNew: Number(fields.get('dailyNew')), dailyReview: Number(fields.get('dailyReview')) };
    if (Object.values(updatedPlan).some((count) => !Number.isInteger(count) || count < 0 || count > 20)) {
      setPlanError('每日新学和每日复习数量必须分别为 0–20 的整数');
      return;
    }
    setSavingPlan(true);
    setPlanError('');
    try {
      setProfile(await learningAgentService.savePlan(updatedPlan));
      closePlanEditor();
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : '学习计划保存失败，请重试');
    } finally {
      setSavingPlan(false);
    }
  }

  return (
    <section className={styles.page} aria-labelledby="learning-agent-title">
      <header className={styles.pageHeader}>
        <div className={styles.titleGroup}>
          <h1 id="learning-agent-title" className={styles.pageTitle}>
            英语学习 Agent
          </h1>
          <button ref={introductionAction} type="button" className={styles.introductionLink}
            aria-haspopup="dialog" aria-expanded={introductionOpen} aria-controls="agent-introduction"
            onClick={() => setIntroductionOpen(true)}>
            <FontAwesomeIcon icon={faCircleQuestion} aria-hidden="true" />
            <span>什么是「英语学习 Agent」？</span>
          </button>
        </div>
        <Link className={styles.historyLink} to="/page/learning-agent/summaries">
          <FontAwesomeIcon icon={faClockRotateLeft} aria-hidden="true" />
          <span>历史小结</span>
          <span aria-hidden="true">→</span>
        </Link>
      </header>

      <div className={styles.overview} data-empty={!profile || undefined}>
        <div className={styles.bookPanel}>
          {profile ? (
            <>
              <div className={styles.coverFrame}>
                {book?.img ? (
                  <img className={styles.coverImage} src={book.img} alt="" />
                ) : (
                  <div className={styles.cover} aria-hidden="true">
                    <span className={styles.coverTitle}>{bookTitle}</span>
                  </div>
                )}
                <button
                  ref={bookAction}
                  className={`${styles.editButton} ${styles.bookEditButton}`}
                  type="button"
                  title="更换词书"
                  aria-label="更换词书"
                  aria-haspopup="dialog"
                  disabled={progressImport.locked}
                  onClick={() => setPickerOpen(true)}
                >
                  <FontAwesomeIcon icon={faPencil} aria-hidden="true" />
                </button>
              </div>
              {book && (
                <div className={styles.progress}>
                  <label htmlFor="learning-agent-progress">已学单词</label>
                  <div className={styles.progressCount}>
                    <strong>{profile.learnedCount ?? 0}</strong>
                    <span> / {book.total_words_count.toLocaleString('zh-CN')} 词</span>
                  </div>
                  <progress id="learning-agent-progress" value={profile.learnedCount ?? 0} max={Math.max(1, book.total_words_count)} />
                </div>
              )}
            </>
          ) : loading ? (
            <p className={styles.feedback} role="status">学习档案加载中…</p>
          ) : loadError ? (
            <div className={styles.feedback}>
              <p role="alert">{loadError}</p>
              <button className={styles.secondaryAction} type="button" onClick={retryProfile}>重试</button>
            </div>
          ) : (
            <button
              ref={bookAction}
              className={styles.emptyCover}
              type="button"
              aria-haspopup="dialog"
              onClick={() => setPickerOpen(true)}
            >
              未选择词书
            </button>
          )}
        </div>

        <div className={styles.details}>
          <section className={styles.introduction}>
            <h2>{bookTitle}</h2>
            {profile?.bookIntroduction && <p>{profile.bookIntroduction}</p>}
          </section>

          <section className={styles.detailSection}>
            <h3>学习路线概要</h3>
            {profile?.learningRoute && <p>{limitLearningRouteSummary(profile.learningRoute)}</p>}
            {profile && !profile.learningRoute && (
              <p>暂未规划，当前按词书原顺序学习</p>
            )}
          </section>

          <section className={`${styles.detailSection} ${styles.planSection}`} aria-labelledby="learning-agent-plan-title">
            <div id="learning-agent-plan">
              {isEditing ? (
                <form className={`${styles.planRow} ${styles.planEditor}`} onSubmit={savePlan}
                  aria-labelledby="learning-agent-plan-title" aria-busy={savingPlan}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && !savingPlan) {
                      event.preventDefault();
                      closePlanEditor();
                    }
                  }}>
                  <span id="learning-agent-plan-title" className={styles.planTitle}>每日词量</span>
                  <div className={styles.planSummary}>
                    {planFields.map(({ name, label, shortLabel }, index) => (
                      <span className={styles.planField} key={name}>
                        {index > 0 && <span aria-hidden="true">·</span>}
                        <label className={styles.planEntry}>
                          {shortLabel}
                          <input
                            className={styles.planInput}
                            type="number"
                            name={name}
                            aria-label={`${label}词数`}
                            title={`${label}：0–20 词`}
                            min={0}
                            max={20}
                            aria-describedby={planError ? 'learning-agent-plan-error' : undefined}
                            step={1}
                            required
                            defaultValue={plan[name]}
                            autoFocus={name === 'dailyNew'}
                            disabled={savingPlan}
                          />
                        </label>
                      </span>
                    ))}
                  </div>
                  <div className={styles.planActions}>
                    <button className={`${styles.planIconButton} ${styles.savePlan}`} type="submit" disabled={savingPlan}
                      title={savingPlan ? '保存中…' : '保存'} aria-label={savingPlan ? '正在保存每日词量' : '保存每日词量'}>
                      <FontAwesomeIcon icon={faCheck} aria-hidden="true" />
                    </button>
                    <button className={styles.planIconButton} type="button" disabled={savingPlan} onClick={closePlanEditor}
                      title="取消" aria-label="取消修改每日词量">
                      <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  ref={editButton}
                  className={`${styles.planRow} ${styles.planRowButton}`}
                  type="button"
                  title="修改每日词量"
                  aria-label={`修改每日词量：新学 ${plan.dailyNew} 词，复习 ${plan.dailyReview} 词`}
                  aria-expanded={false}
                  aria-controls="learning-agent-plan"
                  disabled={!profile || savingPlan}
                  onClick={() => setIsEditing(true)}
                >
                  <span id="learning-agent-plan-title" className={styles.planTitle}>每日词量</span>
                  <span className={styles.planSummary}>
                    <span>新学 <strong>{plan.dailyNew}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span>复习 <strong>{plan.dailyReview}</strong></span>
                  </span>
                  <FontAwesomeIcon className={styles.planEditIcon} icon={faPencil} aria-hidden="true" />
                </button>
              )}
            </div>
            {planError && <p id="learning-agent-plan-error" className={styles.planError} role="alert">{planError}</p>}
          </section>
          <AgentSyncSettings importState={progressImport.state} importDisabled={!profile || isEditing || savingPlan || pickerOpen || preparationOpen}
            hasActiveSession={Boolean(profile?.studySession)} onImport={progressImport.synchronize}
            autoSync={autoSync} onAutoSyncChange={setAutoSync} />
        </div>
      </div>

      <div className={styles.actions}>
        <button ref={startAction} className={styles.startButton} type="button"
          disabled={!profile || (!profile.studySession && plan.dailyNew === 0 && plan.dailyReview === 0) || isEditing || savingPlan || progressImport.locked}
          onClick={() => profile?.studySession?.status === 'learning' ? enterStudy() : setPreparationOpen(true)}>
          {profile?.studySession ? '继续学习' : '开始学习'}
        </button>
      </div>

      {introductionOpen && (
        <LearningAgentIntroductionDialog onClose={() => {
          setIntroductionOpen(false);
          window.requestAnimationFrame(() => introductionAction.current?.focus());
        }} />
      )}
      {pickerOpen && (
        <LearningAgentBookPicker
          currentBookId={profile?.bookId}
          onClose={closeBookPicker}
          onSelected={(updatedProfile) => {
            setProfile(updatedProfile);
            closeBookPicker();
          }}
        />
      )}
      {preparationOpen && profile && (
        <LearningAgentPreparationDialog profile={profile} onReady={enterStudy} onClose={() => {
          setPreparationOpen(false);
          window.requestAnimationFrame(() => startAction.current?.focus());
        }} />
      )}
    </section>
  );
}
