import { CardContent } from '../components/CardContent'
import { CardEditor } from '../components/Cards'
import { Bookmark, BookmarkCheck, EyeOff, Pencil, RotateCw, Undo2 } from 'lucide-react'
import { BookmarkMark } from '../components/Bookmark'
import bookmarkStyles from '../css/Bookmarks.module.css'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import type { CardRecord, DeckInfo, StudySession } from '../../../shared/api'
import type { Rating } from '../../../shared/scheduler'
import { CountChips } from '../components/CountChips'
import { StudyTimer } from '../components/StudyTimer'
import { SessionSummary } from '../components/SessionSummary'
import { HintButton } from '../components/HintButton'
import { Alert, AlertDescription } from '../components/shadcn/alert'
import { Button } from '../components/shadcn/button'
import { CardTypeIcon } from '../components/CardTypeIcon'
import { useCardTypeSettings } from '../components/CardTypeSettings'
import type { CheckResult } from '../components/StudyQuestion'
import { SUGGESTED_RATING, checkAnswer, plainText, type GivenAnswer, type TypedJudgement } from '../../../shared/cardTypes'
import type { PluginCardTypeAnswer, PluginStudiedCard } from '../../../shared/pluginUi'
import styles from '../css/CardTypes.module.css'
import { changeCards } from '../data'
import { dialogOpen } from '../dialogLayers'
import { usePluginProvides } from '../plugins/info'
import { PluginQuestion, cardTypeOf } from '../plugins/PluginQuestion'
import { useContributions } from '../plugins/registry'
import { reportPartError } from '../plugins/report'
import { errorMessage, tellPlugins, type Notify } from '../util'
import { inActivePane } from '../splitView'
import { noteName } from '../../../shared/notes'

// loaded with the first card that is asked as one of its other types
const StudyQuestion = lazy(() => import('../components/StudyQuestion').then((m) => ({ default: m.StudyQuestion })))

const RATE_AFTER_REVEAL_MS = 400
const LEAVE_AFTER_SUMMARY_MS = 400
const PRESSABLE = 'button, [role="treeitem"], a'

const BUTTONS: { rating: Rating; label: string }[] = [
  { rating: 1, label: 'Again' },
  { rating: 2, label: 'Hard' },
  { rating: 3, label: 'Good' },
  { rating: 4, label: 'Easy' }
]

export function Study({
  deckId,
  folder,
  deckName,
  decks,
  onDone,
  onCard,
  onChanged,
  notify
}: {
  /** One deck, or the decks of a folder or a space together. */
  deckId: number | readonly number[]
  /** The folder or space the decks are studied from; its daily limits apply. */
  folder?: string
  deckName: string
  decks: DeckInfo[]
  onDone: () => void
  onCard?: (card: PluginStudiedCard | null) => void
  /** Called after cards were answered so deck counts can be refreshed. */
  onChanged: () => void
  notify: Notify
}) {
  const [session, setSession] = useState<StudySession | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  /** A card asked as a variant: what checking the answer said; null before checking, or while AI judges. */
  const [result, setResult] = useState<CheckResult | null>(null)
  const [judging, setJudging] = useState(false)
  const [editing, setEditing] = useState<CardRecord | null>(null)
  /** Counts the cards shown, so a card asked again right away gets a fresh question. */
  const [attempt, setAttempt] = useState(0)
  /** Checks the variant's answer, for Enter. */
  const checkRef = useRef<(() => void) | null>(null)
  /** Counts the judgements asked of the AI plug-in, so only the latest one is shown. */
  const judgement = useRef(0)
  /** The AI judgements of typed answers, asked while the learner still types, by card and answer. */
  const early = useRef(new Map<string, Promise<TypedJudgement>>())
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [cardTypes] = useCardTypeSettings()
  const pluginTypes = useContributions('cardType')
  /** The attempt whose plug-in card type failed: it is asked as the plain card. */
  const [failedAttempt, setFailedAttempt] = useState<number | null>(null)
  const pluginAnswered = useRef<number | null>(null)
  // a plug-in that judges typed answers is needed, and the learner's switch on
  const aiChecks = usePluginProvides('study.judgeTypedAnswer') && cardTypes.claudeChecks
  const busy = useRef(false)
  /** Answers given in this session, for the progress bar. */
  const answered = useRef(0)
  /** The ratings given in this session, latest last, for the summary at the end. */
  const ratings = useRef<Rating[]>([])
  const [startedAt] = useState(Date.now)
  /** When the session was ended by hand with End or Esc: the summary shows, also while cards are left. */
  const [endedAt, setEndedAt] = useState<number | null>(null)
  /** When the session ran out of cards; a learning card that comes due takes it back. */
  const [emptyAt, setEmptyAt] = useState<number | null>(null)
  const ended = endedAt !== null
  const stoppedAt = endedAt ?? emptyAt
  const end = (): void => (answered.current > 0 && session?.item ? setEndedAt(Date.now()) : onDone())

  // a list of decks is the same scope while it lists the same decks
  const scope = JSON.stringify(deckId)
  // the session goes on when its list of decks changes (a deck added to the space): it ends when the view goes
  const studied = useRef(deckId)
  studied.current = deckId
  useEffect(() => {
    const count = answered
    const decks = studied
    return () => {
      const ids = decks.current
      if (count.current > 0) tellPlugins('study.ended', { deckId: typeof ids === 'number' ? ids : null, deckIds: typeof ids === 'number' ? [ids] : [...ids], answered: count.current })
    }
  }, [])

  const load = useCallback(async () => {
    const next = await window.api.study(JSON.parse(scope) as number | number[], folder)
    setSession(next)
    setLoadError(null)
    setEmptyAt((at) => (next.item ? null : (at ?? Date.now())))
    // a new attempt, also when the same card comes again the same way: its question starts empty
    setAttempt((n) => n + 1)
    setRevealed(false)
    setResult(null)
    setJudging(false)
    judgement.current++
    early.current.clear()
    clearTimeout(draftTimer.current)
  }, [scope, folder])

  const loadOrOfferRetry = useCallback(() => load().catch((e) => setLoadError(errorMessage(e))), [load])

  useEffect(() => {
    void loadOrOfferRetry()
  }, [loadOrOfferRetry])

  // a learning card becomes due within minutes: check again while waiting
  const waiting = !ended && session !== null && session.item === null && session.nextLearningAt !== null
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void load().catch(() => {}), 5_000)
    return () => clearInterval(timer)
  }, [waiting, load])

  const act = useCallback(
    async (fn: () => Promise<void>) => {
      if (busy.current) return
      busy.current = true
      try {
        await fn()
        await loadOrOfferRetry()
        onChanged()
      } catch (e) {
        notify(errorMessage(e), 'error')
      } finally {
        busy.current = false
      }
    },
    [loadOrOfferRetry, notify, onChanged]
  )
  const retryLoad = (): void => void act(() => Promise.resolve())

  const item = ended || loadError !== null ? null : (session?.item ?? null)
  // reversed is studied like the basic card, front and back swapped; the other types are questions to answer
  const reversed = item?.presentation.type === 'reversed'
  const shown =
    item && item.presentation.type !== 'basic' && item.presentation.type !== 'reversed' && item.presentation.type !== 'plugin' ? item.presentation : null
  const asked = item?.presentation.type === 'plugin' && failedAttempt !== attempt ? item.presentation : null
  const pluginType = asked ? cardTypeOf(pluginTypes, asked) : undefined
  const question = item ? (reversed ? item.card.back : item.card.front) : ''
  const solution = item ? (reversed ? item.card.front : item.card.back) : ''
  const cardId = item?.card.id
  useEffect(() => {
    onCard?.(cardId === undefined ? null : { id: cardId, answerShown: revealed, reversed })
  }, [onCard, cardId, revealed, reversed])
  useEffect(() => () => onCard?.(null), [onCard])
  /** The rating checking suggests; Enter or space picks it. */
  const suggested = result?.verdict ? SUGGESTED_RATING[result.verdict] : null
  /** The card whose four ratings were asked for, instead of the one suggested. */
  const [allRatingsFor, setAllRatingsFor] = useState<number | null>(null)

  /** Asks the AI plug-in to judge a typed answer, once per card and answer. */
  const judge = (text: string): Promise<TypedJudgement> | null => {
    if (!item || shown?.type !== 'typed') return null
    const key = `${item.card.id}\n${text.trim()}`
    let asked = early.current.get(key)
    if (!asked) {
      asked = window.api.judgeTypedAnswer(shown.question || plainText(item.card.front), shown.answer, text)
      asked.catch(() => early.current.delete(key))
      early.current.set(key, asked)
    }
    return asked
  }

  /** While a typed answer is written: after a short pause, the AI starts judging it, so checking is quick. */
  const draft = (text: string): void => {
    clearTimeout(draftTimer.current)
    if (!aiChecks || shown?.type !== 'typed' || !text.trim()) return
    if (checkAnswer(shown, { type: 'typed', text }) !== null) return
    draftTimer.current = setTimeout(() => void judge(text)?.catch(() => {}), 700)
  }

  /** Checks a variant's answer; a typed answer that is not a clear match goes to the AI plug-in, when the learner wants that. */
  const check = (given: GivenAnswer): void => {
    if (!item || !shown || revealed) return
    const verdict = checkAnswer(shown, given)
    setRevealed(true)
    if (verdict !== null || given.type !== 'typed' || shown.type !== 'typed' || !aiChecks) {
      setResult({ verdict, feedback: null })
      return
    }
    // a later card is not judged by this answer
    const asked = ++judgement.current
    const done = (r: CheckResult): void => {
      if (asked !== judgement.current) return
      setResult(r)
      setJudging(false)
    }
    setJudging(true)
    clearTimeout(draftTimer.current)
    ;(judge(given.text) ?? Promise.reject(new Error('Nothing to check'))).then(
      (j) => done({ verdict: j.verdict, feedback: j.feedback }),
      (e) => {
        notify(`${errorMessage(e)} Compare the answers yourself.`, 'error')
        done({ verdict: null, feedback: null })
      }
    )
  }
  /** A plug-in's card type reports how the learner did: once per question; a verdict that is not one leaves the rating to the learner. */
  const answerPlugin = (answer: PluginCardTypeAnswer): void => {
    if (!item || revealed || pluginAnswered.current === attempt) return
    pluginAnswered.current = attempt
    const known = answer?.verdict === 'right' || answer?.verdict === 'partly' || answer?.verdict === 'wrong'
    if (!known && pluginType) reportPartError(pluginType.pluginId, new Error('its card type answered with something other than right, partly or wrong'))
    setRevealed(true)
    setResult({ verdict: known ? answer.verdict : null, feedback: known && typeof answer.detail === 'string' && answer.detail ? answer.detail : null })
  }
  // answer time, from showing the question to answering
  const shownAt = useRef(Date.now())
  const revealedAt = useRef(0)
  useEffect(() => {
    if (revealed && !judging) revealedAt.current = performance.now()
  }, [revealed, judging])
  useEffect(() => {
    shownAt.current = Date.now()
  }, [item?.card.id])
  /** What Undo takes back: answers, and changes to a card (suspending, bookmarking), latest first. */
  const done = useRef<({ kind: 'answer'; reviewId: number; position: number } | { kind: 'change'; token: number; undone: string })[]>([])
  const answer = (rating: Rating): void => {
    if (!item) return
    void act(async () => {
      const { reviewId, leech, suspended } = await window.api.answer(item.card.id, rating, Date.now() - shownAt.current)
      if (leech)
        notify(
          `This card keeps slipping away, so it got the tag “leech”${suspended ? ' and was suspended' : ''}. Rewriting it often helps.`
        )
      done.current.push({ kind: 'answer', reviewId, position: ratings.current.length })
      answered.current++
      ratings.current.push(rating)
    })
  }
  const undo = (): void => {
    if (busy.current) return
    if (done.current.length === 0) return notify('Nothing to undo')
    void act(async () => {
      let last = done.current.pop()
      for (; last?.kind === 'change'; last = done.current.pop()) {
        try {
          await window.api.undoChange(last.token)
          notify(last.undone)
          return
        } catch {
          // already undone from the toast: take back what came before
        }
      }
      if (!last) return notify('Nothing to undo')
      if (await window.api.undo(last.reviewId)) {
        answered.current = Math.max(answered.current - 1, 0)
        ratings.current.splice(last.position, 1)
      } else notify('The card has changed since that answer, so it was not undone')
    })
  }
  /** Takes the card out of studying, until it is unsuspended in the deck's card list; Undo brings it back. */
  const suspend = (): void => {
    if (!item) return
    void act(() =>
      changeCards(
        async () => {
          const token = await window.api.setSuspended([item.card.id], true)
          done.current.push({ kind: 'change', token, undone: 'Card unsuspended' })
          return token
        },
        'Card suspended: it no longer comes up until you unsuspend it',
        notify,
        async () => {
          await loadOrOfferRetry()
          onChanged()
        }
      )
    )
  }

  /** Marks the card to come back to, or takes the mark off. The card stays as it is, answer and all. */
  const toggleBookmark = (): void => {
    if (!item || busy.current) return
    const { id } = item.card
    const bookmarked = !item.bookmarked
    const show = (value: boolean): void =>
      setSession((s) => (s?.item?.card.id === id ? { ...s, item: { ...s.item, bookmarked: value } } : s))
    const showCurrent = async (): Promise<void> => show((await window.api.getCard(id)).bookmarked)
    busy.current = true
    changeCards(
      async () => {
        const token = await window.api.setBookmarked([id], bookmarked)
        done.current.push({ kind: 'change', token, undone: bookmarked ? 'Bookmark removed' : 'Bookmark restored' })
        show(bookmarked)
        return token
      },
      bookmarked ? 'Card bookmarked' : 'Bookmark removed',
      notify,
      showCurrent
    )
      .catch((e) => notify(errorMessage(e), 'error'))
      .finally(() => {
        busy.current = false
      })
  }

  const edit = (): void => {
    if (!item) return
    window.api.getCard(item.card.id).then(setEditing, (e) => notify(errorMessage(e), 'error'))
  }

  const clickedControl = useRef<Element | null>(null)
  const reachedWithKeyboard = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return false
    const control = target.closest(PRESSABLE)
    return control !== null && control !== clickedControl.current
  }

  // a second press of the reveal key that follows too fast is a double press, not a rating
  const justRevealed = (): boolean => performance.now() - revealedAt.current < RATE_AFTER_REVEAL_MS

  useEffect(() => {
    const onPointerDown = (e: PointerEvent): void => {
      clickedControl.current = e.target instanceof Element ? e.target.closest(PRESSABLE) : null
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Tab') clickedControl.current = null
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement
      const tag = target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return
      if (!inActivePane(document.querySelector('[data-pane="main"]'))) return
      // a button reached with the keyboard (an option, a pair, a step's arrows, a rating) is pressed with Enter or
      // space as usual; one only clicked keeps the shortcuts, so Enter after picking an option still checks
      // a dialog over the study keeps its keys
      if (dialogOpen()) return
      if ((e.key === ' ' || e.key === 'Enter') && reachedWithKeyboard(target)) return
      // a key still held from closing a dialog does not end the session too
      if (e.key === 'Escape' && e.repeat) return
      if (e.key === 'Escape') return ended ? onDone() : end()
      if ((e.key === ' ' || e.key === 'Enter') && loadError !== null && !ended) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) retryLoad()
        return
      }
      if (e.key === 'Enter' && stoppedAt !== null && !waiting) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat && Date.now() - stoppedAt >= LEAVE_AFTER_SUMMARY_MS) onDone()
        return
      }
      if (ended) return
      if (e.key === 'z' || e.key === 'u') return undo()
      if (!item) return
      if (e.key === 'e') return edit()
      if (e.key === 'm') return toggleBookmark()
      // handled, also for WebKit: it would scroll, or beep when there is nothing to scroll
      // and kept from the row or button that still has the focus from a click (a folder in the sidebar), which would
      // open itself on the same key
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
      }
      if (judging) return
      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        if (shown) checkRef.current?.()
        else if (!pluginType) setRevealed(true)
      } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) answer(Number(e.key) as Rating)
      else if (revealed && (e.key === ' ' || e.key === 'Enter') && !e.repeat && !justRevealed()) answer(suggested ?? 3)
    }
    // before the page's own handlers, so that a row that was clicked does not also act on the space bar
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const loadFailure = loadError !== null && !ended && (
    <Alert variant="destructive">
      <AlertDescription>
        <p>The next card could not be loaded: {loadError}</p>
        <Button variant="outline" onClick={retryLoad}>
          <RotateCw /> Try again
        </Button>
      </AlertDescription>
    </Alert>
  )

  if (!session) return <div className="page study">{loadFailure}</div>

  const { counts } = session
  const left = counts.new + counts.learning + counts.review
  // answers so far against answers plus cards left: it grows with every answer, also while learning cards
  // come back (each counts once in "left", however many steps it still has)
  const progress = left === 0 ? 1 : answered.current / (answered.current + left)
  const verdictBox = item && revealed && !judging && (
    <div className={`reveal ${styles.verdictBox}`}>
      <p className={result?.verdict ? styles[result.verdict] : 'muted'}>
        {result?.verdict === 'right' ? 'Right' : result?.verdict === 'partly' ? 'Partly right' : result?.verdict === 'wrong' ? 'Not right' : 'Compare with the answer and rate yourself'}
        {result?.feedback && <span className={styles.feedback}> · {result.feedback}</span>}
      </p>
      <hr />
      <CardContent content={item.card.back} side="back" cardId={item.card.id} />
    </div>
  )
  return (
    <div className="page study">
      <header className="study-header">
        <div>
          <h1>{deckName}</h1>
          <CountChips counts={counts} active={item?.queue} />
          {!!session.limitedBy?.length && (
            <p className="muted small">
              Held back today by the daily limits of {session.limitedBy.map((path) => `“${noteName(path.split('/').at(-1)!)}”`).join(' and ')}
            </p>
          )}
        </div>
        <div className="row-actions study-actions">
          <StudyTimer startedAt={startedAt} stoppedAt={stoppedAt} />
          {!ended && (
            <HintButton variant="ghost" size="icon" label="Undo last answer" hint="Undo last answer (Z)" onClick={undo}>
              <Undo2 />
            </HintButton>
          )}
          {item && (
            <HintButton
              variant="ghost"
              size="icon"
              label="Bookmark"
              hint={item.bookmarked ? 'Remove the bookmark (M)' : 'Bookmark this card to find it again (M)'}
              className={item.bookmarked ? bookmarkStyles.on : ''}
              aria-pressed={item.bookmarked}
              onClick={toggleBookmark}
            >
              {item.bookmarked ? <BookmarkCheck /> : <Bookmark />}
            </HintButton>
          )}
          {item && (
            <HintButton variant="ghost" size="icon" label="Suspend card" hint="Take this card out of studying; Undo (Z) brings it back" onClick={suspend}>
              <EyeOff />
            </HintButton>
          )}
          {item && (
            <HintButton variant="ghost" size="icon" label="Edit card" hint="Edit this card (E)" onClick={edit}>
              <Pencil />
            </HintButton>
          )}
          {!ended && (
            <Button variant="outline" onClick={end} title="Stop studying (Esc)">
              End
            </Button>
          )}
        </div>
      </header>

      <div className="progress" role="progressbar" aria-label="Session progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
        <div style={{ width: `${progress * 100}%` }} />
      </div>

      {item ? (
        <>
          <div className="flashcard">
            {item.bookmarked && <BookmarkMark className={bookmarkStyles.corner} />}
            {shown ? (
              <>
                <Suspense fallback={null}>
                  <StudyQuestion
                    key={`${attempt}:${item.card.id}:${shown.type}:${shown.index}`}
                    shown={shown}
                    front={item.card.front}
                    seed={`${item.card.id}:${item.intervals.join()}`}
                    // while AI checks a typed answer, the answer stays hidden
                    checked={revealed && !judging}
                    checking={judging}
                    onDraft={draft}
                    onCheck={check}
                    checkRef={checkRef}
                  />
                </Suspense>
                {verdictBox}
              </>
            ) : asked && pluginType ? (
              <>
                <PluginQuestion
                  key={`${attempt}:${item.card.id}:${asked.index}`}
                  type={pluginType}
                  card={item.card}
                  data={asked.data}
                  onAnswer={answerPlugin}
                  onFail={() => setFailedAttempt(attempt)}
                />
                {verdictBox}
              </>
            ) : (
              <>
                {/* with "only the answer", the question goes away once the answer shows */}
                {(!revealed || session.showQuestionWithAnswer) && <CardContent content={question} side="front" cardId={item.card.id} />}
                {revealed && (
                  <div className="reveal">
                    {session.showQuestionWithAnswer && <hr />}
                    <CardContent content={solution} side="back" cardId={item.card.id} />
                  </div>
                )}
                {reversed && (
                  <span className={styles.cornerType} title="Reversed: the back is asked, the front is the answer" aria-label="Reversed">
                    <CardTypeIcon type="reversed" size={14} />
                  </span>
                )}
              </>
            )}
          </div>
          {revealed && judging ? null : revealed && suggested !== null && allRatingsFor !== item.card.id ? (
            // checking said how it went: one button rates it that way and goes on
            <div className="answer-buttons">
              <button className={`answer big r${suggested} ${styles.nextButton}`} onClick={() => answer(suggested)}>
                <small>{item.intervals[suggested - 1]}</small>
                <span>Rate {BUTTONS[suggested - 1].label} · Next</span>
                <kbd>↵</kbd>
              </button>
              <div className={styles.otherRatingRow}>
                <button className={styles.otherRating} onClick={() => setAllRatingsFor(item.card.id)}>
                  Other rating
                </button>
              </div>
            </div>
          ) : revealed ? (
            <div className="answer-buttons">
              {BUTTONS.map(({ rating, label }) => (
                <button
                  key={rating}
                  className={`answer r${rating} ${suggested === rating ? styles.suggestedRating : ''}`}
                  disabled={judging}
                  title={suggested === rating ? 'Suggested by checking your answer (Enter)' : undefined}
                  onClick={() => answer(rating)}
                >
                  <small>{item.intervals[rating - 1]}</small>
                  <span>{label}</span>
                  <kbd>{rating}</kbd>
                </button>
              ))}
            </div>
          ) : shown ? null : (
            <div className="answer-buttons">
              <button className={pluginType ? 'big' : 'primary big'} onClick={() => setRevealed(true)}>
                Show answer {!pluginType && <kbd>space</kbd>}
              </button>
            </div>
          )}
        </>
      ) : loadFailure ? (
        loadFailure
      ) : (
        <SessionSummary
          ratings={ratings.current}
          elapsedMs={(stoppedAt ?? startedAt) - startedAt}
          nextLearningAt={ended ? null : session.nextLearningAt}
          cardsLeft={ended ? left : 0}
          scope={`“${deckName}”`}
          onDone={onDone}
        />
      )}
      {editing && (
        <CardEditor
          card={editing}
          decks={decks}
          notify={notify}
          onClose={() => setEditing(null)}
          onChanged={async () => {
            setEditing(null)
            await loadOrOfferRetry()
            onChanged()
          }}
        />
      )}
    </div>
  )
}
