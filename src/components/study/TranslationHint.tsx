import type { LearningAiContent } from '../../services/learningPreparation';
import styles from './TranslationHint.module.css';

export function TranslationHint({ id, collocationId, collocations }: {
  id: string;
  collocationId: string;
  collocations: LearningAiContent['collocations'];
}) {
  const collocation = collocations.find((item) => item.collocationId === collocationId);

  if (!collocation) return null;

  return (
    <p id={id} className={styles.hint}>句型：<span lang="en">{collocation.phrase}</span></p>
  );
}
