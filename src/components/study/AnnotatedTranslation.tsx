import { Fragment } from 'react';
import { isTranslationErrorSpans } from '../../services/translationErrors';
import type { TranslationErrorSpan } from '../../services/translationErrors';
import styles from './AnnotatedTranslation.module.css';

export function AnnotatedTranslation({ answer, spans, indices }: {
  answer: string;
  spans?: TranslationErrorSpan[];
  /** Omit to show every recorded error; use an empty list to show none. */
  indices?: number[];
}) {
  if (!isTranslationErrorSpans(spans, answer)) return <span className={styles.text}>{answer}</span>;
  const selected = indices === undefined ? null : new Set(indices);
  let cursor = 0;
  const parts = (spans ?? []).filter((_span, index) => selected === null || selected.has(index)).map((span) => {
    const before = answer.slice(cursor, span.start);
    cursor = span.end;
    return (
      <Fragment key={`${span.start}:${span.end}`}>
        {before}
        {span.start === span.end ? (
          <span className={styles.missingWord} role="img" aria-label="此处缺词" title="此处缺词">∧</span>
        ) : <span className={styles.error} title="批注指出的错误">{span.text}</span>}
      </Fragment>
    );
  });
  return <span className={styles.text}>{parts}{answer.slice(cursor)}</span>;
}
