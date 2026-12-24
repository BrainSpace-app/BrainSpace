import { CheckIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { TYPE_LABELS, clozeGaps, compareTyped, matches, missedPairs, shuffled, type GivenAnswer, type Presentation, type Verdict } from '../../../shared/cardTypes'
import styles from '../css/CardTypes.module.css'
import { CardContent } from './CardContent'
import { CardTypeIcon } from './CardTypeIcon'

type Shown = Exclude<Presentation, { type: 'basic' | 'plugin' }>

/** What checking said: the verdict (null: for the learner to judge), and Claude's explanation, if any. */
export interface CheckResult {
  verdict: Verdict | null
  feedback: string | null
}

/**
 * A card asked as one of its variants (shared/cardTypes.ts): the learner answers, then `onCheck` gets the answer.
 * After checking (`checked`), it shows what was right. `checkRef` lets the study screen check with Enter.
 */
export function StudyQuestion({
  shown,
  front,
  seed,
  checked,
  onCheck,
  checkRef,
  checking = false,
  onDraft
}: {
  shown: Shown
  /** The card's front, asked when the variant has no question of its own. */
  front: string
  /** Shuffles options and steps the same way while the card is on screen. */
  seed: string
  checked: boolean
  onCheck: (given: GivenAnswer) => void
  checkRef: MutableRefObject<(() => void) | null>
  /** AI is checking the typed answer: it waits, and the answer stays hidden until then. */
  checking?: boolean
  /** A typed answer as it is being written, so AI can start checking it early. */
  onDraft?: (text: string) => void
}) {
  const question = (text: string) => (text ? <p className={styles.question}>{text}</p> : <CardContent content={front} side="front" />)

  return (
    <div className={styles.study}>
      {/* which type this is, small in the card's corner */}
      <span className={styles.cornerType} title={TYPE_LABELS[shown.type]} aria-label={TYPE_LABELS[shown.type]}>
        <CardTypeIcon type={shown.type} size={14} />
      </span>
      {shown.type === 'choice' && (
        <Choice shown={shown} seed={seed} checked={checked} onCheck={onCheck} checkRef={checkRef} question={question(shown.question)} />
      )}
      {shown.type === 'trueFalse' && <TrueFalse shown={shown} checked={checked} onCheck={onCheck} />}
      {shown.type === 'matching' && <Matching shown={shown} seed={seed} checked={checked} onCheck={onCheck} checkRef={checkRef} />}
      {shown.type === 'cloze' && <Cloze shown={shown} checked={checked} onCheck={onCheck} checkRef={checkRef} />}
      {shown.type === 'ordering' && <Ordering shown={shown} seed={seed} checked={checked} onCheck={onCheck} checkRef={checkRef} />}
      {shown.type === 'typed' && <Typed shown={shown} checked={checked} checking={checking} onDraft={onDraft} onCheck={onCheck} checkRef={checkRef} question={question(shown.question)} />}
    </div>
  )
}

interface Props<T extends Shown['type']> {
  shown: Extract<Shown, { type: T }>
  checked: boolean
  onCheck: (given: GivenAnswer) => void
  checkRef: MutableRefObject<(() => void) | null>
}

/**
 * Registers what Enter does before checking: nothing while nothing is answered yet, so a stray Enter does not count
 * as a wrong answer.
 */
function useCheck(checkRef: MutableRefObject<(() => void) | null>, checked: boolean, answered: boolean, check: () => void): void {
  const latest = useRef(() => {})
  latest.current = () => answered && check()
  useEffect(() => {
    checkRef.current = checked ? null : () => latest.current()
    return () => {
      checkRef.current = null
    }
  }, [checkRef, checked])
}

const CheckButton = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="primary big" onClick={onClick}>
    Check <kbd>↵</kbd>
  </button>
)

const GiveUpButton = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="big" onClick={onClick}>
    Don’t know
  </button>
)

/** Checks what was answered; while nothing is, gives up on the question instead. */
const CheckOrGiveUp = ({ answered, onCheck, onGiveUp }: { answered: boolean; onCheck: () => void; onGiveUp: () => void }) =>
  answered ? <CheckButton onClick={onCheck} /> : <GiveUpButton onClick={onGiveUp} />

function Choice({ shown, seed, checked, onCheck, checkRef, question }: Props<'choice'> & { seed: string; question: React.ReactNode }) {
  const order = useMemo(() => shuffled(shown.options.map((_, i) => i), seed), [shown, seed])
  const [chosen, setChosen] = useState<Set<number>>(new Set())
  const several = shown.options.filter((o) => o.correct).length > 1
  const check = (): void => onCheck({ type: 'choice', chosen: [...chosen] })
  useCheck(checkRef, checked, chosen.size > 0, check)
  return (
    <>
      {question}
      <p className="muted small">{several ? 'Several answers are right: tick all of them' : 'Choose the right answer'}</p>
      <div className={styles.options}>
        {order.map((i) => {
          const option = shown.options[i]
          const picked = chosen.has(i)
          // a right option the learner left out is marked as missed
          const mark = checked ? (option.correct ? `${styles.right} ${picked ? '' : styles.missed}` : picked ? styles.wrong : '') : ''
          return (
            <button
              key={i}
              type="button"
              aria-pressed={picked}
              disabled={checked}
              className={`${styles.option} ${styles.withMark} ${picked ? styles.picked : ''} ${mark}`}
              onClick={() =>
                setChosen((now) => {
                  const next = new Set(several ? now : [])
                  if (now.has(i)) next.delete(i)
                  else next.add(i)
                  return next
                })
              }
            >
              {/* boxes to tick when several are right, a dot to pick one otherwise */}
              <span className={several ? styles.tickBox : styles.radioDot} aria-hidden="true">
                {picked && (several ? <CheckIcon size={12} strokeWidth={3} /> : <span className={styles.dotFill} />)}
              </span>
              {option.text}
            </button>
          )
        })}
      </div>
      {!checked && <CheckOrGiveUp answered={chosen.size > 0} onCheck={check} onGiveUp={check} />}
    </>
  )
}

function TrueFalse({ shown, checked, onCheck }: Omit<Props<'trueFalse'>, 'checkRef'>) {
  const [given, setGiven] = useState<boolean | null>(null)
  return (
    <>
      <p className={styles.question}>{shown.statement}</p>
      <div className={`${styles.options} ${styles.trueFalse}`}>
        {[true, false].map((value) => {
          const mark = checked ? (value === shown.correct ? styles.right : given === value ? styles.wrong : '') : ''
          return (
            <button
              key={String(value)}
              type="button"
              disabled={checked}
              className={`${styles.option} ${given === value ? styles.picked : ''} ${mark}`}
              onClick={() => {
                setGiven(value)
                onCheck({ type: 'trueFalse', value })
              }}
            >
              {value ? 'True' : 'False'}
            </button>
          )
        })}
      </div>
    </>
  )
}

/** A line from (x1, y1) to (x2, y2) that leaves and arrives horizontally. */
const curve = (x1: number, y1: number, x2: number, y2: number): string => {
  const bend = Math.max((x2 - x1) * 0.5, 24)
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
}

/**
 * Two columns facing each other: click an item on one side, then its partner on the other, and a curved line
 * connects them. Clicking a connected pair again takes the line away; connecting an item again moves its line.
 */
function Matching({ shown, seed, checked, onCheck, checkRef }: Props<'matching'> & { seed: string }) {
  const rights = useMemo(() => shuffled(shown.pairs.map((_, i) => i), seed), [shown, seed])
  /** For each left item, the right item (its pair's index) it is connected to. */
  const [chosen, setChosen] = useState<(number | null)[]>(() => shown.pairs.map(() => null))
  const [selected, setSelected] = useState<{ side: 'left' | 'right'; index: number } | null>(null)
  // read by the next click right away, before React has rendered the last one
  const selectedNow = useRef(selected)
  const select = (next: typeof selected): void => {
    selectedNow.current = next
    setSelected(next)
  }
  const box = useRef<HTMLDivElement>(null)
  const lefts = useRef<(HTMLButtonElement | null)[]>([])
  const rightItems = useRef<(HTMLButtonElement | null)[]>([])
  const [lines, setLines] = useState<{ left: number; right: number; d: string }[]>([])

  const connect = (left: number, right: number): void => {
    setChosen((now) => now.map((r, i) => (i === left ? (r === right ? null : right) : r === right ? null : r)))
    select(null)
  }
  const pick = (side: 'left' | 'right', index: number): void => {
    if (checked) return
    const from = selectedNow.current
    if (from && from.side !== side) connect(side === 'left' ? index : from.index, side === 'right' ? index : from.index)
    else select(from?.side === side && from.index === index ? null : { side, index })
  }

  /** The lines to draw: the learner's, and after checking also the right ones that were missed. */
  const shownPairs = useMemo(() => {
    const given = chosen.flatMap((right, left) => (right === null ? [] : [{ left, right }]))
    return checked ? [...given, ...missedPairs(shown, chosen)] : given
  }, [chosen, checked, shown])

  // the lines follow the items, also when the window is resized
  useEffect(() => {
    const draw = (): void => {
      const origin = box.current?.getBoundingClientRect()
      if (!origin) return
      setLines(
        shownPairs.flatMap(({ left, right }) => {
          const a = lefts.current[left]?.getBoundingClientRect()
          const b = rightItems.current[right]?.getBoundingClientRect()
          if (!a || !b) return []
          return [{ left, right, d: curve(a.right - origin.left, a.top + a.height / 2 - origin.top, b.left - origin.left, b.top + b.height / 2 - origin.top) }]
        })
      )
    }
    draw()
    const observer = new ResizeObserver(draw)
    if (box.current) observer.observe(box.current)
    return () => observer.disconnect()
  }, [shownPairs])

  const check = (): void => onCheck({ type: 'matching', chosen })
  const answered = chosen.some((c) => c !== null)
  useCheck(checkRef, checked, answered, check)

  /** How a line looks: chosen, or after checking right, wrong, or the missed right one. */
  const lineClass = (left: number, right: number): string => {
    if (!checked) return styles.line
    if (chosen[left] !== right) return `${styles.line} ${styles.lineMissed}`
    return `${styles.line} ${matches(shown, left, right) ? styles.lineRight : styles.lineWrong}`
  }
  const itemClass = (side: 'left' | 'right', index: number, connected: boolean): string =>
    [
      styles.matchItem,
      connected ? styles.connected : '',
      selected?.side === side && selected.index === index ? styles.selectedItem : '',
      checked && side === 'left' ? (matches(shown, index, chosen[index]) ? styles.right : styles.wrong) : ''
    ].join(' ')

  return (
    <>
      <p className={styles.question}>{shown.prompt || 'Match the pairs'}</p>
      <p className="muted small">{checked ? 'Green: right · red: wrong · dashed: the right pair' : 'Click an item on each side to connect them'}</p>
      <div ref={box} className={styles.matching}>
        <svg className={styles.lines} aria-hidden>
          {lines.map(({ left, right, d }) => (
            <path key={`${left}-${right}`} d={d} className={lineClass(left, right)} />
          ))}
        </svg>
        <div className={styles.column}>
          {shown.pairs.map((pair, i) => (
            <button
              key={i}
              ref={(el) => {
                lefts.current[i] = el
              }}
              type="button"
              disabled={checked}
              aria-pressed={selected?.side === 'left' && selected.index === i}
              aria-label={`${pair.left}${chosen[i] !== null ? `, connected to ${shown.pairs[chosen[i]].right}` : ''}`}
              className={itemClass('left', i, chosen[i] !== null)}
              onClick={() => pick('left', i)}
            >
              {pair.left}
              <span className={styles.dot} aria-hidden />
            </button>
          ))}
        </div>
        <div className={styles.column}>
          {rights.map((r) => (
            <button
              key={r}
              ref={(el) => {
                rightItems.current[r] = el
              }}
              type="button"
              disabled={checked}
              aria-pressed={selected?.side === 'right' && selected.index === r}
              className={itemClass('right', r, chosen.includes(r))}
              onClick={() => pick('right', r)}
            >
              <span className={styles.dot} aria-hidden />
              {shown.pairs[r].right}
            </button>
          ))}
        </div>
      </div>
      {!checked && <CheckOrGiveUp answered={answered} onCheck={check} onGiveUp={check} />}
    </>
  )
}

function GapAnswer({ given, answer }: { given: string; answer: string }) {
  if (compareTyped(given, answer) === 'right') return <span className={styles.gapAnswer}>{answer}</span>
  return (
    <span className={`${styles.gapAnswer} ${styles.missed}`}>
      {given.trim() && (
        <>
          <s>{given}</s>{' '}
        </>
      )}
      <u>{answer}</u>
    </span>
  )
}

function Cloze({ shown, checked, onCheck, checkRef }: Props<'cloze'>) {
  const gaps = useMemo(() => clozeGaps(shown.text), [shown])
  const parts = useMemo(() => shown.text.split(/\{\{.+?\}\}/), [shown])
  const [given, setGiven] = useState<string[]>(() => gaps.map(() => ''))
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  useEffect(() => inputs.current[0]?.focus(), [])
  const answered = given.some((g) => g.trim())
  const check = (): void => onCheck({ type: 'cloze', gaps: given })
  const nextEmptyOrCheck = (current: number): void => {
    const isEmpty = (i: number): boolean => !given[i].trim()
    const later = gaps.findIndex((_, i) => i > current && isEmpty(i))
    const next = later >= 0 ? later : gaps.findIndex((_, i) => isEmpty(i))
    if (next >= 0) inputs.current[next]?.focus()
    else check()
  }
  useCheck(checkRef, checked, true, () => nextEmptyOrCheck(-1))
  return (
    <>
      <p className={styles.cloze}>
        {parts.map((part, i) => (
          <span key={i}>
            {part}
            {i < gaps.length &&
              (checked ? (
                <GapAnswer given={given[i] ?? ''} answer={gaps[i]} />
              ) : (
                <input
                  ref={(el) => {
                    inputs.current[i] = el
                  }}
                  className={styles.gap}
                  aria-label={`Gap ${i + 1}`}
                  value={given[i]}
                  onChange={(e) => setGiven(given.map((g, j) => (j === i ? e.target.value : g)))}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    nextEmptyOrCheck(i)
                  }}
                />
              ))}
          </span>
        ))}
      </p>
      {!checked && <CheckOrGiveUp answered={answered} onCheck={check} onGiveUp={() => onCheck({ type: 'cloze', gaps: given })} />}
    </>
  )
}

function Ordering({ shown, seed, checked, onCheck, checkRef }: Props<'ordering'> & { seed: string }) {
  const [order, setOrder] = useState<number[]>(() => shuffled(shown.steps.map((_, i) => i), seed))
  const [gaveUp, setGaveUp] = useState(false)
  const move = (from: number, by: -1 | 1): void => {
    const to = from + by
    if (to < 0 || to >= order.length) return
    const next = [...order]
    ;[next[from], next[to]] = [next[to], next[from]]
    setOrder(next)
  }
  const check = (): void => onCheck({ type: 'ordering', order })
  const giveUp = (): void => {
    setGaveUp(true)
    setOrder(shown.steps.map((_, i) => i))
    onCheck({ type: 'ordering', order: [] })
  }
  useCheck(checkRef, checked, true, check)
  return (
    <>
      <p className={styles.question}>{shown.prompt || 'Put the steps in order'}</p>
      <ol className={styles.steps}>
        {order.map((step, place) => (
          <li key={step} className={checked && !gaveUp ? (shown.steps[step] === shown.steps[place] ? styles.right : styles.wrong) : ''}>
            <span className={styles.place}>{place + 1}.</span>
            <span>{shown.steps[step]}</span>
            {checked ? (
              // equal steps are right in each other's place
              shown.steps[step] !== shown.steps[place] && <span className={styles.solution}>should be {step + 1}.</span>
            ) : (
              <span className="row-actions">
                <button type="button" className="icon-button" title="Move up" disabled={place === 0} onClick={() => move(place, -1)}>
                  ↑
                </button>
                <button type="button" className="icon-button" title="Move down" disabled={place === order.length - 1} onClick={() => move(place, 1)}>
                  ↓
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {!checked && (
        <div className={styles.checkOrGiveUp}>
          <GiveUpButton onClick={giveUp} />
          <CheckButton onClick={check} />
        </div>
      )}
    </>
  )
}

function Typed({
  shown,
  checked,
  checking,
  onDraft,
  onCheck,
  checkRef,
  question
}: Props<'typed'> & { checking: boolean; onDraft?: (text: string) => void; question: React.ReactNode }) {
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  const answered = text.trim() !== ''
  const check = (): void => {
    if (answered) onCheck({ type: 'typed', text })
  }
  useCheck(checkRef, checked, answered, check)
  return (
    <>
      {question}
      <input
        ref={input}
        className={styles.typed}
        placeholder="Type your answer"
        disabled={checked || checking}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          onDraft?.(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          check()
        }}
        // leaving the field checks the answer; not when the whole window loses focus
        onBlur={() => {
          if (!checked && !checking && document.hasFocus()) check()
        }}
      />
      {checked && (
        <p className={styles.expected}>
          Expected: <b>{shown.answer}</b>
        </p>
      )}
      {checking ? (
        <p className={styles.checking} role="status">
          <span className="spinner" /> Checking your answer…
        </p>
      ) : (
        !checked && <CheckOrGiveUp answered={answered} onCheck={check} onGiveUp={() => onCheck({ type: 'typed', text: '' })} />
      )}
    </>
  )
}
