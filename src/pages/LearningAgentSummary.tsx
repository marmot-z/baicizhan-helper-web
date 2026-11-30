import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { accountSession } from '../services/accountSession';
import { learningAgentService } from '../services/learningAgentService';
import { gradeLabels } from '../services/learningStudy';
import { formatSummaryTime, summaryErrorWordCount, summaryWordTags } from '../services/learningSummary';
import type { StudySummary, SummaryEvidence, SummaryTeachingCard, SummaryTranslationAttempt, SummaryWord } from '../services/learningSummary';
import { useAuthStore } from '../stores/authStore';
import styles from './LearningAgentSummary.module.css';

const categories = { grammar: '语法', collocation: '搭配', meaning: '词义与信息', spelling: '拼写', expression: '表达优化' };
const skipReason = (reason: string | null) => reason === 'playback_error' ? '音频播放失败' : '学习资源不可用';

function TranslationAttempt({ attempt, label }: { attempt: SummaryTranslationAttempt; label: string }) {
  return (
    <div className={styles.answer}>
      <span className={styles.answerLabel}>{label} · {gradeLabels[attempt.grade]}</span>
      <p lang="en">{attempt.answer}</p>
      <p>{attempt.feedback}</p>
      <p><span className={styles.answerLabel}>针对你的建议译文</span><span lang="en">{attempt.suggestedEn}</span></p>
    </div>
  );
}

function WordReview({ word, evidence }: { word: SummaryWord; evidence: SummaryEvidence[] }) {
  const tags = summaryWordTags(word);
  const otherEvidence = evidence.filter((item) => item.topicId === word.topicId && item.kind !== 'translation');
  const hasDetails = word.translations.some((item) => item.attempts.length > 0) || otherEvidence.length > 0 || word.spelling.skipped || word.listening.skipped;
  return (
    <article className={styles.word} id={`word-${word.topicId}`}>
      <div className={styles.wordHeading}>
        <strong lang="en">{word.word}</strong>
        <span>{word.meanings.join('；')}</span>
      </div>
      <div className={styles.tags}>
        {tags.map((tag) => <span key={tag.text} className={styles.tag} data-tone={tag.tone}>{tag.text}</span>)}
      </div>
      {hasDetails && (
        <details className={styles.details}>
          <summary>查看 {word.word} 的答题过程</summary>
          {word.translations.map((exercise, index) => {
            const first = exercise.attempts[0];
            const last = exercise.attempts[exercise.attempts.length - 1];
            return (
              <section key={exercise.collocationId} className={styles.answer}>
                <h3>翻译 {index + 1}</h3>
                <p>{exercise.chinese}</p>
                {exercise.hintUsed && <span className={styles.tag}>使用过提示</span>}
                {first ? <TranslationAttempt attempt={first} label={!word.recorded ? '已保存批改' : exercise.attempts.length > 1 ? '首次提交' : '本次提交'} /> : <p className={styles.muted}>这道题的作答过程未完整记录。</p>}
                {exercise.attempts.length > 2 && (
                  <details className={styles.details}>
                    <summary>查看中间 {exercise.attempts.length - 2} 次提交</summary>
                    {exercise.attempts.slice(1, -1).map((attempt, attemptIndex) => <TranslationAttempt key={attempt.evidenceId} attempt={attempt} label={`第 ${attemptIndex + 2} 次提交`} />)}
                  </details>
                )}
                {exercise.attempts.length > 1 && last && <TranslationAttempt attempt={last} label={word.recorded ? '最后提交' : '最后保存的批改'} />}
                <p><span className={styles.answerLabel}>学习材料参考译文</span><span lang="en">{exercise.referenceEn}</span></p>
              </section>
            );
          })}
          {otherEvidence.map((item) => (
            <div key={item.id} className={styles.answer}>
              <span className={styles.answerLabel}>{item.kind === 'spelling' ? '拼写记录' : '听辨记录'}</span>
              <p><span className={styles.muted}>你的回答：</span><span lang="en">{item.answer}</span></p>
              <p><span className={styles.muted}>目标答案：</span><span lang="en">{item.expectedAnswer}</span></p>
              <p>{item.feedback}</p>
            </div>
          ))}
          {word.spelling.skipped && <p className={styles.muted}>拼写跳过原因：{skipReason(word.spelling.skipReason)}。</p>}
          {word.listening.skipped && <p className={styles.muted}>听辨跳过原因：{skipReason(word.listening.skipReason)}。</p>}
        </details>
      )}
    </article>
  );
}

function EvidenceSources({ ids, evidence }: { ids: string[]; evidence: SummaryEvidence[] }) {
  const selected = evidence.filter((item) => ids.includes(item.id));
  return (
    <details className={styles.details}>
      <summary>查看依据 · {selected.length} 条学习记录</summary>
      <ul className={styles.sourceList}>
        {selected.map((item) => (
          <li key={item.id}>
            <a href={`#word-${item.topicId}`} lang="en">{item.word}</a>
            {item.chinese && <p>{item.chinese}</p>}
            <p lang="en">{item.answer}</p>
            <p className={styles.muted}>{item.feedback}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

function TeachingCard({ card, evidence }: { card: SummaryTeachingCard; evidence: SummaryEvidence[] }) {
  const words = [...new Map(evidence.filter((item) => card.evidenceIds.includes(item.id)).map((item) => [item.topicId, item])).values()];
  const questions = new Set(evidence.filter((item) => card.evidenceIds.includes(item.id)).map((item) => item.questionId)).size;
  return (
    <article className={styles.lesson}>
      <div className={styles.tags}>
        <span className={styles.tag}>{categories[card.category]} · {card.kind === 'error' ? '错误提醒' : '表达建议'}</span>
        <span className={styles.tag}>涉及 {questions} 道题</span>
      </div>
      <h3 style={{ marginTop: 12 }}>{card.title}</h3>
      <p className={styles.lessonRule}>{card.explanation}</p>
      {card.examples.map((example) => {
        const source = evidence.find((item) => item.id === example.evidenceId);
        return (
          <div key={example.evidenceId} className={styles.answer}>
            {source?.chinese && <p>{source.chinese}</p>}
            <p><span className={styles.answerLabel}>你写的</span><span lang="en">{source?.answer}</span></p>
            <p><span className={styles.answerLabel}>建议修改</span><span lang="en">{example.correctedEn}</span></p>
          </div>
        );
      })}
      {card.reminder && <p><strong>记住这一点：</strong>{card.reminder}</p>}
      <div className={styles.answer}>
        <span className={styles.answerLabel}>换个句子看看</span>
        <p lang="en">{card.exampleEn}</p>
        <p className={styles.muted}>{card.exampleCn}</p>
      </div>
      <div className={styles.sources}>
        <span className={styles.muted}>相关单词</span>
        {words.map((item) => <a key={item.topicId} href={`#word-${item.topicId}`} lang="en">{item.word}</a>)}
      </div>
      <EvidenceSources ids={card.evidenceIds} evidence={evidence} />
    </article>
  );
}

export function LearningAgentSummaryContent({ summary }: { summary: StudySummary }) {
  const { metrics } = summary;
  const errorWords = summaryErrorWordCount(summary);
  const errorWordLabel = errorWords.complete ? String(errorWords.count) : errorWords.count ? `≥ ${errorWords.count}` : '—';
  return (
    <>
      <section className={`${styles.card} ${styles.hero}`}>
        <h2>完成了 {summary.totalWords} 个新词的学习</h2>
        <p className={styles.muted}>词书 #{summary.bookId} · {formatSummaryTime(summary.completedAt)}</p>
        <p>学习记录已保存。回顾这轮的作答过程，看看哪些地方已经做对、哪些值得再留意。</p>
        <dl className={styles.stats}>
          <div><dt>完成单词</dt><dd>{summary.totalWords}</dd></div>
          <div><dt>出现过错误的词</dt><dd>{errorWordLabel}</dd></div>
          <div><dt>资源跳过环节</dt><dd>{metrics.skippedStages}</dd></div>
        </dl>
        <p className={styles.muted}>拼写错误 {metrics.spellingErrors ?? '—'} 次 · 翻译错误 {metrics.translationErrors ?? '—'} 次 · 听辨错误 {metrics.listeningErrors ?? '—'} 次</p>
        <p className={styles.muted}>翻译错误次数统计关键含义有误或表达存在明显问题的提交。轻微语法问题也会在小教学中提醒，资源问题导致的跳过不计错。{!errorWords.complete && ' 部分过程记录不足，错误词数仅展示已确认的部分。'}</p>
      </section>
      {summary.incompleteRecords && (
        <aside className={styles.notice}>
          <p>这批学习的部分过程记录不完整，首次作答、提示或重试信息可能缺失。这里只展示已记录的内容，“—”表示记录不足。</p>
        </aside>
      )}
      <section className={styles.card} aria-labelledby="summary-words">
        <div className={styles.sectionHeading}>
          <div><h2 id="summary-words">本轮学习的单词</h2><p>{summary.incompleteRecords ? '展示已保存的作答与批改，可以展开查看。' : '首次表现与最后结果都保留，完成学习后也可以回来查看。'}</p></div>
          <span className={styles.tag}>{summary.words.length} 词</span>
        </div>
        {summary.words.map((word) => <WordReview key={word.topicId} word={word} evidence={summary.evidence} />)}
      </section>
      {summary.teaching.strengths.length > 0 && (
        <section className={styles.card} aria-labelledby="summary-strengths">
          <h2 id="summary-strengths">这轮做得好的地方</h2>
          {summary.teaching.strengths.map((strength, index) => (
            <div className={styles.highlight} key={index}>
              <p>{strength.text}</p>
              <EvidenceSources ids={strength.evidenceIds} evidence={summary.evidence} />
            </div>
          ))}
        </section>
      )}
      {summary.teaching.status === 'ready' && (
        <section className={styles.card} aria-labelledby="summary-lessons">
          <div className={styles.sectionHeading}>
            <div><h2 id="summary-lessons">值得记住的小提醒</h2><p>结合你本轮的回答整理，相同问题合并回顾。</p></div>
          </div>
          {summary.teaching.cards.length ? summary.teaching.cards.map((card) => <TeachingCard key={card.id} card={card} evidence={summary.evidence} />) : (
            <p className={styles.muted}>这轮没有需要补充的小教学。你仍可以展开单词列表，回看具体的作答反馈。</p>
          )}
        </section>
      )}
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
  const [teachingError, setTeachingError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [request, setRequest] = useState({ attempt: 0, generate: false });

  useEffect(() => {
    const abort = new AbortController();
    setLoading(!request.generate);
    if (!request.generate) setSummary(null);
    setLoadError('');
    setTeachingError('');
    setGenerating(false);
    void Promise.resolve().then(async () => {
      if (abort.signal.aborted) return;
      let loaded: StudySummary;
      try {
        loaded = await learningAgentService.getStudySummary(sessionId, abort.signal);
        if (abort.signal.aborted) return;
        setSummary(loaded);
        setLoading(false);
      } catch (error) {
        if (!abort.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : '学习小结加载失败，请重试');
          setLoading(false);
        }
        return;
      }
      if (loaded.teaching.status !== 'idle' && loaded.teaching.status !== 'generating' && !request.generate) return;
      if (loaded.teaching.status === 'ready') return;
      setGenerating(true);
      try {
        const result = await learningAgentService.generateStudySummary(sessionId, abort.signal, (progress) => {
          if (!abort.signal.aborted) setSummary(progress);
        });
        if (!abort.signal.aborted) setSummary(result);
      } catch (error) {
        if (!abort.signal.aborted) setTeachingError(error instanceof Error ? error.message : '小教学暂时生成失败，请重试');
      } finally {
        if (!abort.signal.aborted) setGenerating(false);
      }
    });
    return () => abort.abort();
  }, [sessionId, request]);

  const failed = Boolean(teachingError || summary?.teaching.status === 'failed');
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><span className={styles.eyebrow}>英语学习 Agent</span><h1>学习小结</h1></div>
        <Link to="/page/learning-agent/summaries">历史小结</Link>
      </header>
      {loading && <p role="status">正在加载学习小结…</p>}
      {loadError && (
        <div className={styles.notice} role="alert">
          <p>{loadError}</p>
          <button type="button" onClick={() => setRequest((value) => ({ attempt: value.attempt + 1, generate: false }))}>重新加载</button>
        </div>
      )}
      {summary && (
        <>
          {(generating || (!failed && (summary.teaching.status === 'idle' || summary.teaching.status === 'generating'))) && (
            <aside className={styles.notice} role="status"><p>学习记录已保存，正在整理针对本轮回答的小教学…你可以先回顾单词，也可以稍后再回来查看。</p></aside>
          )}
          {failed && (
            <aside className={styles.notice} data-error="true">
              <p role="alert">{teachingError || summary.teaching.error || '小教学暂时生成失败，请重试。'} 学习记录已保存，可以继续查看本轮表现。</p>
              <button type="button" disabled={generating} onClick={() => setRequest((value) => ({ attempt: value.attempt + 1, generate: true }))}>重新生成小教学</button>
            </aside>
          )}
          <LearningAgentSummaryContent summary={summary} />
        </>
      )}
      <div className={styles.actions}><Link to="/page/learning-agent">返回 Agent 首页</Link></div>
    </main>
  );
}
