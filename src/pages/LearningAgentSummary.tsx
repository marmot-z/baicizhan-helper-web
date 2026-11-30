import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { accountSession } from '../services/accountSession';
import { learningAgentService } from '../services/learningAgentService';
import { formatSummaryAttempts, formatSummaryTime } from '../services/learningSummary';
import type {
  StudySummary, SummaryEvidence, SummaryPart, SummaryStatus, SummaryTranslationGroup, SummaryWord,
} from '../services/learningSummary';
import { useAuthStore } from '../stores/authStore';
import styles from './LearningAgentSummary.module.css';

function WordOverview({ word }: { word: SummaryWord }) {
  return (
    <li className={styles.word}>
      <div className={styles.wordHeading}>
        <strong lang="en">{word.word}</strong>
        <span>{word.meanings.join('；')}</span>
      </div>
      <ul className={styles.collocations} aria-label={`${word.word} 的固定搭配`}>
        {word.collocations.map((item) => (
          <li key={item.collocationId}><span lang="en">{item.phrase}</span><span>{item.chinese}</span></li>
        ))}
      </ul>
      <p className={styles.wordCounts}>
        <span>拼写 {formatSummaryAttempts(word.spelling.errors, word.spelling.attempts, word.spelling.skipped)}</span>
        <span>翻译 {formatSummaryAttempts(word.translationStats.errors, word.translationStats.attempts)}</span>
        <span>听写 {formatSummaryAttempts(word.listening.errors, word.listening.attempts, word.listening.skipped)}</span>
      </p>
    </li>
  );
}

function CorrectionExample({ example, evidence }: {
  example: SummaryTranslationGroup['examples'][number];
  evidence: SummaryEvidence[];
}) {
  const source = evidence.find((item) => item.id === example.evidenceId);

  return (
    <div className={styles.correction}>
      {source?.chinese && <p className={styles.prompt}>{source.chinese}</p>}
      <p><span className={styles.answerLabel}>原句</span><span lang="en">{source?.answer}</span></p>
      <p><span className={styles.answerLabel}>修改</span><span lang="en">{example.correctedEn}</span></p>
    </div>
  );
}

function TranslationAdvice({ group, evidence }: { group: SummaryTranslationGroup; evidence: SummaryEvidence[] }) {
  const first = group.examples[0];
  const remaining = group.examples.slice(1);
  const affectedWords = [...new Set(evidence.filter((item) => group.evidenceIds.includes(item.id)).map((item) => item.word))];

  return (
    <article className={styles.translationAdvice}>
      <h4>{group.errorType}</h4>
      <p className={styles.rule}>{group.rule}</p>
      {affectedWords.length > 0 && <p className={styles.relatedWords}>涉及单词：<span lang="en">{affectedWords.join('、')}</span></p>}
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
  const hasSuggestions = suggestions.spellingSuggestions.length > 0 || suggestions.translationGroups.length > 0;

  return (
    <>
      <section className={styles.card} aria-labelledby="summary-assessment">
        <div className={styles.assessmentHeading}>
          <div>
            <h2 id="summary-assessment">这次学得怎么样</h2>
            <p className={styles.meta}>{formatSummaryTime(summary.completedAt)} · 学习 {summary.totalWords} 词</p>
          </div>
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
      <section className={styles.card} aria-labelledby="summary-words">
        <h2 id="summary-words">学习了什么</h2>
        <ul className={styles.wordList}>{summary.words.map((word) => <WordOverview key={word.topicId} word={word} />)}</ul>
      </section>
      <section className={styles.card} aria-labelledby="summary-suggestions">
        <h2 id="summary-suggestions">接下来注意什么</h2>
        <PartState status={suggestions.status} error={suggestions.error} part="suggestions" busy={busy} onRetry={onRetry} />
        {suggestions.status === 'ready' && !hasSuggestions && <p className={styles.muted}>这次没有需要特别提醒的拼写或翻译问题，继续保持。</p>}
        {suggestions.spellingSuggestions.length > 0 && (
          <section className={styles.adviceSection} aria-labelledby="spelling-advice">
            <h3 id="spelling-advice">记住单词拼写</h3>
            <ul className={styles.spellingAdvice}>
              {suggestions.spellingSuggestions.map((item) => {
                const word = summary.words.find((entry) => entry.topicId === item.topicId);

                return (
                  <li key={item.topicId}>
                    <div className={styles.adviceWord}><strong lang="en">{word?.word}</strong><span>拼错 {word?.spelling.errors} 次</span></div>
                    <p>{item.advice}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {suggestions.translationGroups.length > 0 && (
          <section className={styles.adviceSection} aria-labelledby="translation-advice">
            <h3 id="translation-advice">把句子表达准确</h3>
            {suggestions.translationGroups.map((group) => <TranslationAdvice key={group.errorType} group={group} evidence={summary.evidence} />)}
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
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const [summary, setSummary] = useState<StudySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [streamError, setStreamError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [request, setRequest] = useState<{ attempt: number; part?: SummaryPart }>({ attempt: 0 });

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

      if (!request.part && !pending) {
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
  }, [sessionId, request]);

  const reload = () => setRequest((value) => ({ attempt: value.attempt + 1 }));
  const retryPart = (part: SummaryPart) => setRequest((value) => ({ attempt: value.attempt + 1, part }));

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1>学习小结</h1>
        <Link to="/page/learning-agent/summaries">历史小结</Link>
      </header>
      {loading && <p role="status">正在加载学习小结…</p>}
      {loadError && (
        <div className={styles.notice} role="alert">
          <p>{loadError}</p>
          <button type="button" onClick={reload}>重新加载</button>
        </div>
      )}
      {streamError && (
        <div className={styles.notice} role="alert">
          <p>{streamError} 已生成的内容会保留。</p>
          <button type="button" onClick={reload}>重新连接</button>
        </div>
      )}
      {summary && <LearningAgentSummaryContent summary={summary} busy={generating} onRetry={retryPart} />}
      <div className={styles.actions}><Link to="/page/learning-agent">返回 Agent 首页</Link></div>
    </main>
  );
}
