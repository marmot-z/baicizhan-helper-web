import type { TranslationGrade } from '../../services/learningStudy';
import { isTranslationErrorSpans } from '../../services/translationErrors';
import { AnnotatedTranslation } from './AnnotatedTranslation';
import styles from './TranslationFeedback.module.css';

export function TranslationFeedback({ answer, grade, referenceEn }: {
  answer: string;
  grade: TranslationGrade;
  referenceEn: string;
}) {
  const showAnnotations = grade.grade !== 'perfect' && !!grade.errorSpans?.length && isTranslationErrorSpans(grade.errorSpans, answer);

  return (
    <>
      {showAnnotations && (
        <p className={styles.original}>
          <span className={styles.label}>原句: </span>
          <span lang="en"><AnnotatedTranslation answer={answer} spans={grade.errorSpans} /></span>
        </p>
      )}
      <p>{grade.feedback}</p>
      <p className={styles.reference}>
        <span className={styles.label}>参考译文: </span>
        <span lang="en">{referenceEn}</span>
      </p>
    </>
  );
}
