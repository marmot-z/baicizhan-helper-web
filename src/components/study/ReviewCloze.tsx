import { Fragment, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRight, faCircleCheck, faCircleExclamation } from '@fortawesome/free-solid-svg-icons';
import type { ClozeAnswers, ClozeGrade, LearningAiContent, LearningReviewContent } from '../../services/learningPreparation';
import styles from './ReviewCloze.module.css';

export function ReviewCloze({ exercises, collocations, answers, grades, submitted, busy, isLastWord, onChange, onSubmit, onNext, onBlur }: {
  exercises: LearningReviewContent['clozeExercises'];
  collocations: LearningAiContent['collocations'];
  answers: ClozeAnswers;
  grades: ClozeGrade[];
  submitted: boolean;
  busy: boolean;
  isLastWord: boolean;
  onChange: (answers: ClozeAnswers) => void;
  onSubmit: () => void;
  onNext: () => void;
  onBlur: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [validated, setValidated] = useState(false);
  return (
    <form ref={form} className={styles.form} noValidate onSubmit={(event) => {
      event.preventDefault();
      if (busy || submitted) return;
      setValidated(true);
      const missing = exercises.flatMap((exercise, index) => exercise.answers.flatMap((_, blank) =>
        answers[exercise.collocationId]?.[blank]?.trim() ? [] : [`${index}-${blank}`]));
      if (missing.length) {
        form.current?.querySelector<HTMLInputElement>(`input[data-blank="${missing[0]}"]`)?.focus();
        return;
      }
      onSubmit();
    }}>
      {exercises.map((exercise, index) => {
        const grade = submitted ? grades.find((item) => item.collocationId === exercise.collocationId) : undefined;
        const collocation = collocations.find((item) => item.collocationId === exercise.collocationId);
        const missing = validated && exercise.answers.some((_, blank) => !answers[exercise.collocationId]?.[blank]?.trim());
        return (
          <article key={exercise.collocationId} className={styles.exercise} aria-labelledby={`cloze-prompt-${index}`}>
            <div className={styles.exerciseHeading}>
              <div className={styles.promptRow}>
                <span className={styles.number} aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <p className={styles.prompt} id={`cloze-prompt-${index}`}>{exercise.chinese}</p>
              </div>
              {grade && (
                <span className={styles.result} data-correct={grade.correct}>
                  <FontAwesomeIcon icon={grade.correct ? faCircleCheck : faCircleExclamation} aria-hidden="true" />
                  {grade.correct ? '回答正确' : '需要巩固'}
                </span>
              )}
            </div>
            <div className={styles.sentence} lang="en">
              {exercise.parts.map((part, blank) => (
                <Fragment key={blank}>
                  <span>{part}</span>
                  {blank < exercise.answers.length && (
                    <input
                      data-blank={`${index}-${blank}`}
                      aria-label={`第 ${index + 1} 题第 ${blank + 1} 空`}
                      aria-describedby={`cloze-prompt-${index}${missing ? ` cloze-error-${index}` : ''}`}
                      aria-invalid={validated && !answers[exercise.collocationId]?.[blank]?.trim() || undefined}
                      value={answers[exercise.collocationId]?.[blank] ?? ''}
                      style={{ width: `${Math.max(5, Math.min(18, (answers[exercise.collocationId]?.[blank]?.length ?? 0) + 1))}ch` }}
                      autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                      maxLength={200} disabled={busy} readOnly={submitted} onBlur={onBlur}
                      onChange={(event) => {
                        const next = exercise.answers.map((_, position) => answers[exercise.collocationId]?.[position] ?? '');
                        next[blank] = event.target.value;
                        onChange({ ...answers, [exercise.collocationId]: next });
                      }}
                    />
                  )}
                </Fragment>
              ))}
            </div>
            {missing && !submitted && <p className={styles.error} id={`cloze-error-${index}`}>请填写本题全部空位。</p>}
            {grade && !grade.correct && (
              <p className={styles.reference} role="status">
                <span className={styles.referenceLabel}>正确答案：</span>
                <span className={styles.referenceAnswer} lang="en">{exercise.answers.join(' ')}</span>
              </p>
            )}
            {grade && collocation && (
              <p className={styles.usage}>
                <span><span>固定搭配：</span><span className={styles.usagePhrase} lang="en">{collocation.phrase}</span></span>
                <span>{collocation.chinese}</span>
              </p>
            )}
          </article>
        );
      })}
      <div className={styles.actions}>
        {!submitted ? <button type="submit" disabled={busy}>{busy ? '批改中…' : '提交填空'}</button> : (
          <button type="button" disabled={busy} onClick={onNext}>
            {isLastWord ? '完成复习' : '下一词'}
            <FontAwesomeIcon icon={faArrowRight} aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  );
}
