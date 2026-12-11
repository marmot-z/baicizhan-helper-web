import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faHeadphones, faLanguage, faPen } from '@fortawesome/free-solid-svg-icons';
import { accountSession } from '../services/accountSession';
import { learningAgentService } from '../services/learningAgentService';
import { formatSummaryTime, MAX_TRANSLATION_SUGGESTIONS } from '../services/learningSummary';
import type {
  StudySummary, SummaryEvidence, SummaryPart, SummaryStatus, SummaryTranslationGroup, SummaryWord,
} from '../services/learningSummary';
import { useAuthStore } from '../stores/authStore';
import { useLearningAccess } from '../hooks/useLearningAccess';
import styles from './LearningAgentSummary.module.css';
import { AnnotatedTranslation } from '../components/study/AnnotatedTranslation';
import { exportLearningSummaryPdf } from '../utils/learningSummaryPdf';
import AgentStudySyncStatus from '../components/study/AgentStudySyncStatus';

const skillIcons = { listening: faHeadphones, translation: faLanguage, spelling: faPen };
const skillLabels = { listening: '听写', translation: '翻译', spelling: '拼写' };

function SummaryErrorCount({ kind, errors, attempts, skipped = false }: {
  kind: keyof typeof skillIcons;
  errors: number | null;
  attempts: number | null;
  skipped?: boolean;
}) {
  const recorded = errors !== null && attempts !== null;
  const correct = !skipped && recorded && errors === 0;
  const text = skipped ? '已跳过' : !recorded ? '未记录' : `${errors} 次`;
  const result = correct ? '全部正确' : skipped || !recorded ? text : `错误${errors}次`;
  const description = `${skillLabels[kind]}${result}`;

  return (
    <span className={styles.errorCount} role="img" aria-label={description} title={description}>
      <FontAwesomeIcon icon={skillIcons[kind]} className={styles.skillIcon} aria-hidden="true" />
      {correct ? (
        <FontAwesomeIcon icon={faCheck} className={styles.correctIcon} aria-hidden="true" />
      ) : <span aria-hidden="true">{text}</span>}
    </span>
  );
}

function WordRow({ word, isNew, isReview }: { word: SummaryWord; isNew: boolean; isReview: boolean }) {
  return (
    <tr>
      <th scope="row" className={styles.wordCell}>
        <span className={styles.wordHeading}>
          <strong lang="en">{word.word}</strong>
          {isNew && <span className={styles.newBadge} lang="en" aria-label="新词">New</span>}
        </span>
        <span className={styles.meanings}>{word.meanings.join('；')}</span>
      </th>
      <td>
        <ul className={styles.collocations} aria-label={`${word.word} 的固定搭配`}>
          {word.collocations.map((item) => (
            <li key={item.collocationId}><span lang="en">{item.phrase}</span><span>{item.chinese}</span></li>
          ))}
        </ul>
      </td>
      <td>
        <p className={styles.wordCounts}>
          {!isReview && <SummaryErrorCount kind="listening" errors={word.listening.errors} attempts={word.listening.attempts} skipped={word.listening.skipped} />}
          <SummaryErrorCount kind="translation" errors={word.translationStats.errors} attempts={word.translationStats.attempts} />
          <SummaryErrorCount kind="spelling" errors={word.spelling.errors} attempts={word.spelling.attempts} skipped={word.spelling.skipped} />
        </p>
      </td>
      <td className={styles.learningRounds}>{word.learningCount == null ? '未记录' : `第 ${word.learningCount} 轮`}</td>
    </tr>
  );
}

function CorrectionExample({ example, evidence }: {
  example: SummaryTranslationGroup['examples'][number];
  evidence: SummaryEvidence[];
}) {
  const source = evidence.find((item) => item.id === example.evidenceId);

  return (
    <div className={styles.correction} data-pdf-keep-together>
      <div className={styles.correctionHeading}>
        {source?.chinese && <p className={styles.prompt}>{source.chinese}</p>}
        {source?.word && <span className={styles.relatedWords} lang="en" aria-label={`涉及单词：${source.word}`}>{source.word}</span>}
      </div>
      <p className={styles.answerRow}>
        <span className={styles.answerLabel}>原句</span>
        <span lang="en"><AnnotatedTranslation answer={source?.answer ?? ''} spans={source?.errorSpans} indices={example.errorSpanIndices ?? []} /></span>
      </p>
      <p className={styles.answerRow}><span className={styles.answerLabel}>修改</span><span lang="en">{example.correctedEn}</span></p>
    </div>
  );
}

function TranslationAdvice({ group, evidence, position }: {
  group: SummaryTranslationGroup;
  evidence: SummaryEvidence[];
  position: number;
}) {
  const first = group.examples[0];
  const remaining = group.examples.slice(1);

  return (
    <article className={styles.translationAdvice} data-pdf-keep-together>
      <h4>{`${position}. ${group.errorType}`}</h4>
      <p className={styles.rule}>{group.rule}</p>
      {first && <CorrectionExample example={first} evidence={evidence} />}
      {remaining.length > 0 && (
        <details className={styles.details}>
          <summary>还有 {remaining.length} 句同类问题</summary>
          {remaining.map((example) => <CorrectionExample key={example.evidenceId} example={example} evidence={evidence} />)}
        </details>
      )}
    </article>
  );
}

function PartState({ status, error, part, busy, onRetry }: {
  status: SummaryStatus;
  error: string | null;
  part: SummaryPart;
  busy: boolean;
  onRetry?: (part: SummaryPart) => void;
}) {
  const label = part === 'assessment' ? '评价' : '建议';

  if (status === 'ready') {
    return null;
  }

  if (status === 'generating' || (status === 'idle' && busy)) {
    return <p className={styles.muted} role="status">正在整理学习{label}…</p>;
  }

  return (
    <div className={styles.partState}>
      <p className={styles.muted} role={status === 'failed' ? 'alert' : 'status'}>
        {status === 'failed' ? error || `学习${label}暂时生成失败，请重试。` : `学习${label}尚未生成。`}
      </p>
      {onRetry && (
        <button type="button" disabled={busy} onClick={() => onRetry(part)}>
          {status === 'failed' ? `重新生成${label}` : `生成${label}`}
        </button>
      )}
    </div>
  );
}

export function LearningAgentSummaryContent({ summary, busy = false, onRetry }: {
  summary: StudySummary;
  busy?: boolean;
  onRetry?: (part: SummaryPart) => void;
}) {
  const { assessment, suggestions } = summary;
  const translationGroups = suggestions.translationGroups.slice(0, MAX_TRANSLATION_SUGGESTIONS);
  const hasSuggestions = suggestions.spellingSuggestions.length > 0 || suggestions.translationGroups.length > 0;

  return (
    <>
      <section className={styles.reportSection} aria-label="学习评价">
        <div className={styles.assessmentHeading}>
          <p className={styles.meta}>{formatSummaryTime(summary.completedAt)} · 新学 {summary.newTopicIds.length} 词 · 复习 {summary.reviewTopicIds.length} 词</p>
          {assessment.score !== null && (
            <p className={styles.score} aria-label={`本次学习评分 ${assessment.score} 分`}>
              <strong>{assessment.score}</strong><span>分</span>
            </p>
          )}
        </div>
        {assessment.evaluation && <p className={styles.evaluation}>{assessment.evaluation}</p>}
        <PartState status={assessment.status} error={assessment.error} part="assessment" busy={busy} onRetry={onRetry} />
        {summary.incompleteRecords && <p className={styles.recordNotice}>部分学习记录缺失，未记录的次数不计为零。</p>}
      </section>
      <section className={styles.reportSection} aria-labelledby="summary-words">
        <h2 id="summary-words">学习内容</h2>
        <p className={styles.tableHint} data-pdf-ignore>左右滑动查看完整表格</p>
        <div className={styles.tableWrapper} role="region" aria-labelledby="summary-words" tabIndex={0}>
          <table className={styles.wordTable} aria-labelledby="summary-words">
            <colgroup>
              <col className={styles.wordColumn} />
              <col className={styles.collocationColumn} />
              <col className={styles.countColumn} />
              <col className={styles.roundColumn} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">单词与释义</th>
                <th scope="col">固定搭配与用法</th>
                <th scope="col">作答情况</th>
                <th scope="col">学习轮数</th>
              </tr>
            </thead>
            <tbody>{summary.words.map((word) => (
              <WordRow key={word.topicId} word={word} isNew={summary.newTopicIds.includes(word.topicId)}
                isReview={summary.reviewTopicIds.includes(word.topicId)} />
            ))}</tbody>
          </table>
        </div>
      </section>
      <section className={styles.reportSection} aria-labelledby="summary-suggestions">
        <h2 id="summary-suggestions">待提升项</h2>
        <PartState status={suggestions.status} error={suggestions.error} part="suggestions" busy={busy} onRetry={onRetry} />
        {suggestions.status === 'ready' && !hasSuggestions && <p className={styles.muted}>这次没有需要特别提醒的拼写或翻译问题，继续保持。</p>}
        {suggestions.spellingSuggestions.length > 0 && (
          <section className={styles.adviceSection} aria-labelledby="spelling-advice">
            <h3 id="spelling-advice">拼写</h3>
            <ul className={styles.spellingAdvice}>
              {suggestions.spellingSuggestions.map((item, index) => {
                const word = summary.words.find((entry) => entry.topicId === item.topicId);

                return (
                  <li key={item.topicId} data-pdf-keep-together>
                    <div className={styles.adviceWord}>
                      <strong lang="en">{`${index + 1}. ${word?.word ?? ''}`}</strong>
                      <span>拼错 {word?.spelling.errors} 次</span>
                    </div>
                    <p>{item.advice}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {translationGroups.length > 0 && (
          <section className={styles.adviceSection} aria-labelledby="translation-advice">
            <h3 id="translation-advice">翻译</h3>
            {translationGroups.map((group, index) => (
              <TranslationAdvice key={group.errorType} group={group} evidence={summary.evidence} position={index + 1} />
            ))}
          </section>
        )}
      </section>
    </>
  );
}

export default function LearningAgentSummary() {
  const accountVersion = useAuthStore(accountSession.getVersion);
  const { sessionId = '' } = useParams<{ sessionId: string }>();

  return <SummaryPage key={`${accountVersion}:${sessionId}`} />;
}

function SummaryPage() {
  const { access, error: accessError, refresh: refreshAccess } = useLearningAccess();
  const canGenerate = access?.allowed === true;
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const [summary, setSummary] = useState<StudySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [streamError, setStreamError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const report = useRef<HTMLElement | null>(null);
  const exportController = useRef<AbortController | null>(null);
  const [request, setRequest] = useState<{ attempt: number; part?: SummaryPart }>({ attempt: 0 });

  useEffect(() => () => exportController.current?.abort(), []);

  async function downloadPdf() {
    if (!summary || !report.current || loading || generating || exportController.current) return;
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    setExportError('');
    try {
      await exportLearningSummaryPdf(report.current, summary.completedAt, summary.sessionId, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setExportError(error instanceof Error ? error.message : 'PDF 导出失败，请重试');
    } finally {
      if (!controller.signal.aborted) setExporting(false);
      if (exportController.current === controller) exportController.current = null;
    }
  }

  useEffect(() => {
    const abort = new AbortController();
    setLoadError('');
    setStreamError('');
    setGenerating(false);
    void Promise.resolve().then(async () => {
      if (abort.signal.aborted) {
        return;
      }

      let loaded: StudySummary;

      try {
        loaded = await learningAgentService.getStudySummary(sessionId, abort.signal);

        if (abort.signal.aborted) {
          return;
        }

        setSummary(loaded);
        setLoading(false);
      } catch (error) {
        if (!abort.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : '学习小结加载失败，请重试');
          setLoading(false);
        }

        return;
      }

      const pending = [loaded.assessment.status, loaded.suggestions.status].some((state) => state === 'idle' || state === 'generating');

      if (!canGenerate || (!request.part && !pending)) {
        return;
      }

      setGenerating(true);

      try {
        const result = await learningAgentService.generateStudySummary(sessionId, abort.signal, (progress) => {
          if (!abort.signal.aborted) {
            setSummary(progress);
          }
        }, request.part);

        if (!abort.signal.aborted) {
          setSummary(result);
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          setStreamError(error instanceof Error ? error.message : '小结连接已中断，请重新加载');
        }
      } finally {
        if (!abort.signal.aborted) {
          setGenerating(false);
        }
      }
    });

    return () => abort.abort();
  }, [sessionId, request, canGenerate]);

  const reload = () => setRequest((value) => ({ attempt: value.attempt + 1 }));
  const retryPart = (part: SummaryPart) => setRequest((value) => ({ attempt: value.attempt + 1, part }));

  return (
    <main className={`${styles.page} ${styles.reportPage}`}>
      <article ref={report} className={styles.report} aria-labelledby="summary-title">
        <header className={styles.reportHeader}>
          <h1 id="summary-title">学习小结</h1>
          <button type="button" className={styles.downloadButton} data-pdf-ignore
            disabled={!summary || loading || generating || exporting} aria-busy={exporting} onClick={() => void downloadPdf()}>
            {exporting ? '正在导出…' : '下载 PDF'}
          </button>
        </header>
        {loading && <p role="status" data-pdf-ignore>正在加载学习小结…</p>}
        {loadError && (
          <div className={styles.notice} role="alert" data-pdf-ignore>
            <p>{loadError}</p>
            <button type="button" onClick={reload}>重新加载</button>
          </div>
        )}
        {streamError && (
          <div className={styles.notice} role="alert" data-pdf-ignore>
            <p>{streamError} 已生成的内容会保留。</p>
            {canGenerate && <button type="button" onClick={reload}>重新连接</button>}
          </div>
        )}
        {accessError && <div className={styles.notice} role="alert" data-pdf-ignore>
          <p>{accessError} 历史小结仍可查看和下载。</p>
          <button type="button" onClick={() => void refreshAccess()}>重新校验会员</button>
        </div>}
        {access && !canGenerate && <p className={styles.notice} data-pdf-ignore>
          查看和下载历史小结不受影响，补生成或重试 AI 分析需要有效会员。<Link to="/page/vip-center">前往会员中心</Link>
        </p>}
        {summary && <LearningAgentSummaryContent summary={summary} busy={generating} onRetry={canGenerate ? retryPart : undefined} />}
        {exportError && <p className={styles.notice} role="alert" data-pdf-ignore>{exportError}</p>}
        <footer className={styles.actions} data-pdf-ignore>
          <Link to="/page/learning-agent">返回 Agent 首页</Link>
          <AgentStudySyncStatus sessionId={sessionId} />
        </footer>
      </article>
    </main>
  );
}
