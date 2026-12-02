import { CheckIcon } from 'lucide-react'
import type { Variant } from '../../../shared/cardTypes'
import styles from '../css/CardTypes.module.css'
import { CardContent } from './CardContent'

/** A card type with its solution, as plain reading: what is asked and what is right. */
export function VariantSolution({ variant, front, back }: { variant: Variant; front: string; back: string }) {
  const question = (text: string) => (text ? <p className={styles.question}>{text}</p> : <CardContent content={front} side="front" />)
  switch (variant.type) {
    case 'choice':
      return (
        <div className={styles.solved}>
          {question(variant.question)}
          <ul className={styles.solutionList}>
            {variant.options.map((o, i) => (
              <li key={i} className={o.correct ? styles.solutionRight : styles.solutionOther}>
                <span className={styles.solutionMark}>{o.correct && <CheckIcon size={15} aria-label="right" />}</span>
                {o.text}
              </li>
            ))}
          </ul>
        </div>
      )
    case 'trueFalse':
      return (
        <div className={styles.solved}>
          <p className={styles.question}>{variant.statement}</p>
          <p className={styles.solutionRight}>{variant.correct ? 'True' : 'False'}</p>
        </div>
      )
    case 'matching':
      return (
        <div className={styles.solved}>
          {variant.prompt && <p className={styles.question}>{variant.prompt}</p>}
          <ul className={styles.solutionPairs}>
            {variant.pairs.map((p, i) => (
              <li key={i}>
                <span>{p.left}</span>
                <span className={styles.solutionArrow}>→</span>
                <span className={styles.solutionRight}>{p.right}</span>
              </li>
            ))}
          </ul>
        </div>
      )
    case 'cloze':
      return (
        <div className={styles.solved}>
          <p className={styles.clozeSolution}>
            {variant.text.split(/(\{\{.+?\}\})/g).map((part, i) =>
              /^\{\{.+\}\}$/.test(part) ? (
                <mark key={i} className={styles.solutionGap}>
                  {part.slice(2, -2).trim()}
                </mark>
              ) : (
                part
              )
            )}
          </p>
        </div>
      )
    case 'ordering':
      return (
        <div className={styles.solved}>
          {variant.prompt && <p className={styles.question}>{variant.prompt}</p>}
          <ol className={styles.solutionList}>
            {variant.steps.map((step, i) => (
              <li key={i}>
                <span className={styles.solutionMark}>{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
        </div>
      )
    case 'typed':
      return (
        <div className={styles.solved}>
          {question(variant.question)}
          <p className={styles.solutionRight}>{variant.answer}</p>
        </div>
      )
    case 'reversed':
      return (
        <div className={styles.solved}>
          <CardContent content={back} side="front" />
          <p className={styles.howReversed}>↓ answer: the front</p>
          <CardContent content={front} side="back" />
        </div>
      )
    case 'plugin':
      return null
  }
}
