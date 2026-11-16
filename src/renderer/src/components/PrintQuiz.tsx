import { LETTERS, printOrder, printedAnswer, type Variant } from '../../../shared/cardTypes'
import { Fragment } from 'react'
import styles from '../css/PrintQuiz.module.css'
import { CardContent } from './CardContent'

export { styles as quizKeyStyles }

/** The answer to a printed quiz, above the card's back. */
export const QuizKey = ({ variant, seed }: { variant: Variant; seed: string }) => <p className={styles.key}>✓ {printedAnswer(variant, seed)}</p>

/** An empty box to tick or to write a letter or number into. */
const Box = () => <span className={styles.box} aria-hidden="true" />

/**
 * A card printed as a quiz to do on paper (PrintDialog.tsx): boxes to tick, letters to match, steps to number, gaps
 * to fill. The order of options, items and steps is shuffled as `printedAnswer` expects (shared/cardTypes.ts).
 */
export function PrintQuiz({ variant, front, seed }: { variant: Variant; front: string; seed: string }) {
  const order = printOrder(variant, seed)
  const question = (text: string) => (text ? <p className={styles.question}>{text}</p> : <CardContent content={front} side="front" />)
  switch (variant.type) {
    case 'choice':
      return (
        <div className={styles.quiz}>
          {question(variant.question)}
          <p className={styles.how}>{variant.options.filter((o) => o.correct).length > 1 ? 'Tick all right answers' : 'Tick the right answer'}</p>
          <ul className={styles.options}>
            {order.map((i) => (
              <li key={i}>
                <Box /> {variant.options[i].text}
              </li>
            ))}
          </ul>
        </div>
      )
    case 'trueFalse':
      return (
        <div className={styles.quiz}>
          <p className={styles.question}>{variant.statement}</p>
          <p className={styles.row}>
            <span>
              <Box /> True
            </span>
            <span>
              <Box /> False
            </span>
          </p>
        </div>
      )
    case 'matching':
      return (
        <div className={styles.quiz}>
          <p className={styles.question}>{variant.prompt || 'Match the pairs'}</p>
          <p className={styles.how}>Draw a line from each item to its match</p>
          {/* the items face each other with a dot each and room between them for the line */}
          <div className={styles.matching}>
            {variant.pairs.map((pair, i) => (
              <Fragment key={i}>
                <span className={styles.left}>
                  <span className={styles.label}>{i + 1}.</span> {pair.left}
                </span>
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.track} aria-hidden="true" />
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.right}>
                  <span className={styles.label}>{LETTERS[i]}.</span> {variant.pairs[order[i]].right}
                </span>
              </Fragment>
            ))}
          </div>
        </div>
      )
    case 'ordering':
      return (
        <div className={styles.quiz}>
          <p className={styles.question}>{variant.prompt || 'Put the steps in order'}</p>
          <p className={styles.how}>Number the steps: 1 first</p>
          <ul className={styles.options}>
            {order.map((step, place) => (
              <li key={step}>
                <Box /> <span className={styles.label}>{LETTERS[place]}.</span> {variant.steps[step]}
              </li>
            ))}
          </ul>
        </div>
      )
    case 'cloze':
      return (
        <div className={styles.quiz}>
          <p className={styles.cloze}>
            {variant.text.split(/\{\{.+?\}\}/).map((part, i, parts) => (
              <span key={i}>
                {part}
                {i < parts.length - 1 && <span className={styles.gap} />}
              </span>
            ))}
          </p>
        </div>
      )
    case 'typed':
      return (
        <div className={styles.quiz}>
          {question(variant.question)}
          <span className={styles.line} aria-hidden="true" />
        </div>
      )
    case 'reversed':
      // not printed as a quiz (printedVariant skips it): the card is printed as question and answer
      return null
  }
}
