import { useEffect, useRef, useState } from 'react'
import type { Counts, StudyItem } from '../../../shared/api'
import { DIALOG_LANGUAGES, imagesIn, type DialogExchange, type DialogGrade, type DialogLanguage, type DialogQuestion, type DialogStatus } from '../../../shared/dialog'
import type { Rating } from '../../../shared/scheduler'
import { CardContent } from '../components/CardContent'
import { CountChips } from '../components/CountChips'
import { loadVoices, localeOf, speak, stopSpeaking } from '../speech'
import { errorMessage, type Notify } from '../util'
import '../dialog.css'

// The dialog mode: the app reads each due card aloud as a question (worded by Claude, through Claude Code), listens to the
// answer with macOS speech recognition, grades it, says what was right or missing, and schedules the card with
// that grade. The grade can be changed with the buttons until the next card starts.

/** "selfgrade": the answer is an image the model does not see, so the student grades it. */
type Phase = 'starting' | 'thinking' | 'speaking' | 'listening' | 'grading' | 'feedback' | 'selfgrade' | 'paused' | 'done' | 'error'

interface Turn {
  id: number
  who: 'tutor' | 'you'
  text: string
  rating?: Rating
}

const RATINGS: { rating: Rating; label: string }[] = [
  { rating: 1, label: 'Again' },
  { rating: 2, label: 'Hard' },
  { rating: 3, label: 'Good' },
  { rating: 4, label: 'Easy' }
]

const PHASE_LABEL: Record<Phase, string> = {
  starting: 'Getting ready…',
  thinking: 'Thinking of a question…',
  speaking: 'Asking…',
  listening: 'Listening — answer out loud',
  grading: 'Checking your answer…',
  feedback: 'Feedback',
  selfgrade: 'How well did you know it?',
  paused: 'Paused',
  done: 'All done',
  error: 'Something went wrong'
}

/** Spoken commands instead of an answer. */
function commandOf(answer: string): 'repeat' | 'stop' | null {
  const a = answer.trim().toLowerCase().replace(/[.!?,]/g, '')
  if (/^(wiederholen|wiederhole|nochmal|noch mal|noch einmal|bitte wiederholen|repeat|repeat that|say that again|again please)$/.test(a)) return 'repeat'
  if (/^(stopp|stop|beenden|ende|aufhören|end|quit)$/.test(a)) return 'stop'
  return null
}

/** A spoken grade, when grading oneself. */
function ratingOf(said: string): Rating | null {
  const a = said.trim().toLowerCase()
  if (/\b(nochmal|noch mal|again|falsch|wrong|nicht gewusst|keine ahnung)\b/.test(a)) return 1
  if (/\b(schwer|hard|teilweise|halb|partly)\b/.test(a)) return 2
  if (/\b(leicht|einfach|easy|perfekt|perfect)\b/.test(a)) return 4
  if (/\b(gut|good|richtig|right)\b/.test(a)) return 3
  return null
}

const SELF_GRADE: Record<string, string> = {
  de: 'Die Antwort enthält ein Bild, das ich nicht sehen kann. Schau es dir an: Wie gut wusstest du es? Sag nochmal, schwer, gut oder leicht.',
  en: "The answer has an image I can't see. Have a look: how well did you know it? Say again, hard, good or easy."
}

const HEARD_NOTHING: Record<string, string> = {
  de: 'Ich habe nichts gehört. Ich frage noch einmal.',
  en: "I didn't hear anything. Let me ask again."
}
const ALL_DONE: Record<string, string> = {
  de: 'Das war alles für heute. Gut gemacht!',
  en: "That's everything for today. Well done!"
}

export function Dialog({
  deckId,
  deckName,
  onDone,
  onSettings,
  onChanged,
  notify
}: {
  deckId: number
  deckName: string
  onDone: () => void
  onSettings: () => void
  /** Called after a card was answered, so deck counts can be refreshed. */
  onChanged: () => void
  notify: Notify
}) {
  const [status, setStatus] = useState<DialogStatus | null>(null)
  const [phase, setPhase] = useState<Phase>('starting')
  const [error, setError] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [heard, setHeard] = useState('')
  const [counts, setCounts] = useState<Counts | null>(null)
  const [item, setItem] = useState<StudyItem | null>(null)
  const [grade, setGrade] = useState<DialogGrade | null>(null)
  const [chosen, setChosen] = useState<Rating | null>(null)
  const [showCard, setShowCard] = useState(false)
  const [typed, setTyped] = useState('')
  /** The deck's own language; null uses its parent's or the default from Settings. */
  const [deckLanguage, setDeckLanguage] = useState<DialogLanguage | null>(null)

  // each run of the loop has a number; pausing or leaving starts a new one, and the old run stops at its next step
  const run = useRef(0)
  const statusRef = useRef<DialogStatus | null>(null)
  const questions = useRef(new Map<number, DialogQuestion>())
  /** The grade to schedule the card with; the buttons change it. */
  const rating = useRef<Rating | null>(null)
  /** Set by "I don't know" and the text field, instead of what was said. */
  const override = useRef<string | null>(null)
  /** A grade button was clicked: go on without the pause after the feedback. */
  const picked = useRef(false)
  const skipPause = useRef<() => void>(() => {})
  const language = useRef('en')
  const nextTurn = useRef(0)
  /** The cards asked so far, for the transitions between questions. */
  const history = useRef<DialogExchange[]>([])
  const log = useRef<HTMLDivElement>(null)

  const say = (who: Turn['who'], text: string, r?: Rating): void =>
    setTurns((t) => [...t, { id: nextTurn.current++, who, text, rating: r }])

  const talk = (text: string): Promise<void> => {
    const s = statusRef.current!
    return speak(text, language.current, s)
  }

  /** Asks the card until it has an answer; null when the run was stopped. */
  async function askCard(token: number, card: StudyItem, q: DialogQuestion): Promise<Rating | null> {
    const alive = (): boolean => run.current === token
    let tries = 0
    for (;;) {
      setPhase('speaking')
      await talk(q.question)
      if (!alive()) return null
      setPhase('listening')
      setHeard('')
      override.current = null
      let answer = await window.api.dialogListen(localeOf(q.language))
      setHeard('')
      if (!alive()) return null
      if (override.current !== null) answer = override.current
      const command = override.current === null ? commandOf(answer) : null
      if (command === 'stop') {
        onDone()
        return null
      }
      if (command === 'repeat') continue
      if (!answer.trim() && tries++ === 0) {
        await talk(HEARD_NOTHING[q.language] ?? HEARD_NOTHING.en)
        if (!alive()) return null
        continue
      }
      say('you', answer.trim() || '…')
      const hasImages = imagesIn(card.card.front + card.card.back).length > 0
      // the answer is (partly) an image the model is not shown: the student grades it
      if (imagesIn(card.card.back).length > 0 && !statusRef.current!.sendImages) {
        setShowCard(true)
        const r = await gradeYourself(token, q.language)
        if (r === null) return null
        say('tutor', 'Graded by you', r)
        history.current.push({ question: q.question, answer: answer.trim(), feedback: '(graded by the student)', rating: r })
        return r
      }
      setPhase('grading')
      const g = await window.api.dialogGrade(card.card.id, q.question, answer)
      if (!alive()) return null
      setGrade(g)
      setChosen(g.rating)
      rating.current = g.rating
      picked.current = false
      say('tutor', g.feedback, g.rating)
      history.current.push({ question: q.question, answer: answer.trim(), feedback: g.feedback, rating: g.rating })
      setPhase('feedback')
      if (hasImages) setShowCard(true)
      await talk(g.feedback)
      // a moment to change the grade before the next card
      if (!picked.current)
        await new Promise<void>((r) => {
          skipPause.current = r
          setTimeout(r, 1200)
        })
      return alive() ? rating.current : null
    }
  }

  /** Shows the card and waits for a grade, said aloud or clicked; null when the run was stopped. */
  async function gradeYourself(token: number, lang: string): Promise<Rating | null> {
    const alive = (): boolean => run.current === token
    rating.current = null
    picked.current = false
    setChosen(null)
    setPhase('selfgrade')
    await talk(SELF_GRADE[lang] ?? SELF_GRADE.en)
    for (let tries = 0; alive() && !picked.current; tries++) {
      // after two tries without a grade it was heard, only the buttons are left
      const said = tries < 2 ? await window.api.dialogListen(localeOf(lang)) : await new Promise<string>((r) => (skipPause.current = () => r('')))
      if (!alive()) return null
      if (picked.current) break
      const r = ratingOf(said)
      if (r) {
        rating.current = r
        setChosen(r)
        break
      }
    }
    return alive() ? rating.current : null
  }

  async function loop(token: number): Promise<void> {
    const alive = (): boolean => run.current === token
    try {
      for (;;) {
        const session = await window.api.study(deckId)
        if (!alive()) return
        setCounts(session.counts)
        if (!session.item) {
          setItem(null)
          setPhase('done')
          await talk(ALL_DONE[language.current] ?? ALL_DONE.en)
          return
        }
        const card = session.item
        const shownAt = Date.now()
        setItem(card)
        setGrade(null)
        setChosen(null)
        setShowCard(false)
        setPhase('thinking')
        let q = questions.current.get(card.card.id)
        if (!q) {
          q = await window.api.dialogQuestion(card.card.id, deckId, history.current.slice(-6))
          questions.current.set(card.card.id, q)
          if (!alive()) return
          say('tutor', q.question)
        }
        language.current = q.language
        const r = await askCard(token, card, q)
        if (r === null || !alive()) return
        const { leech } = await window.api.answer(card.card.id, r, Date.now() - shownAt)
        if (leech) notify('Leech: this card keeps being forgotten, so it got the tag “leech”.')
        questions.current.delete(card.card.id)
        onChanged()
      }
    } catch (e) {
      if (!alive()) return
      setError(errorMessage(e))
      setPhase('error')
    }
  }

  const start = (): void => {
    setError('')
    void loop(++run.current)
  }

  const halt = (): void => {
    run.current++
    stopSpeaking()
    void window.api.dialogStopListening()
  }

  useEffect(() => {
    let live = true
    void (async () => {
      const [s, own] = await Promise.all([window.api.dialogStatus(), window.api.dialogDeckLanguage(deckId), loadVoices()])
      if (!live) return
      setDeckLanguage(own)
      statusRef.current = s
      setStatus(s)
      if (s.claudeReady && s.speechAvailable) start()
    })().catch((e) => notify(errorMessage(e), 'error'))
    const off = window.api.onDialogListening((e) => {
      if (e.type === 'partial') setHeard(e.text)
    })
    return () => {
      live = false
      off()
      halt()
      // the quiz's Claude Code process is let go with it
      void window.api.dialogEnd()
    }
  }, [deckId])

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' })
  }, [turns, heard])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (e.key === 'Escape') onDone()
      else if ((phase === 'feedback' || phase === 'selfgrade') && ['1', '2', '3', '4'].includes(e.key)) choose(Number(e.key) as Rating)
      else if (e.key === ' ' && phase === 'listening') {
        e.preventDefault()
        void window.api.dialogStopListening()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /** Takes another grade and goes on to the next card. */
  const choose = (r: Rating): void => {
    rating.current = r
    setChosen(r)
    picked.current = true
    stopSpeaking()
    skipPause.current()
    if (phase === 'selfgrade') void window.api.dialogStopListening()
  }

  const answerWith = (text: string): void => {
    override.current = text
    void window.api.dialogStopListening()
  }

  if (!status) return <div className="page" />

  if (!status.claudeReady || !status.speechAvailable) {
    return (
      <div className="page study">
        <div className="panel done">
          <h2>Dialog mode needs a little setup</h2>
          {!status.claudeReady && (
            <p className="muted">
              The questions are worded and your answers checked by Claude, through Claude Code on your own subscription.{' '}
              {status.claudeProblem} Set it up in Settings › Study assistant.
            </p>
          )}
          {!status.speechAvailable && (
            <p className="muted">
              Speech recognition uses macOS's own. Its helper is built with the Xcode command line tools (pnpm native).
            </p>
          )}
          <div className="row-actions">
            <button onClick={onDone}>Back to deck</button>
            {!status.claudeReady && (
              <button className="primary" onClick={onSettings}>
                Open Settings
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const busy = phase !== 'paused' && phase !== 'done' && phase !== 'error'
  return (
    <div className="page study dialog-mode">
      <header className="study-header">
        <div>
          <h1>{deckName}</h1>
          {counts && <CountChips counts={counts} active={item?.queue} />}
        </div>
        <div className="row-actions">
          <select
            className="dialog-language"
            title="The language this deck is asked in (its subdecks too)"
            value={deckLanguage ?? ''}
            onChange={(e) => {
              const next = (e.target.value || null) as DialogLanguage | null
              setDeckLanguage(next)
              void (async () => {
                await window.api.dialogSetDeckLanguage(deckId, next)
                // ask the current card again, in the new language
                questions.current.clear()
                if (phase !== 'done') {
                  halt()
                  start()
                }
              })()
            }}
          >
            <option value="">Language: default ({DIALOG_LANGUAGES.find(([l]) => l === status.language)?.[1]})</option>
            {DIALOG_LANGUAGES.map(([l, label]) => (
              <option key={l} value={l}>
                {label}
              </option>
            ))}
          </select>
          {busy ? (
            <button
              onClick={() => {
                halt()
                setPhase('paused')
              }}
            >
              Pause
            </button>
          ) : (
            phase === 'paused' && (
              <button className="primary" onClick={start}>
                Continue
              </button>
            )
          )}
          <button onClick={onDone} title="Stop and go back to the deck (Esc)">
            End
          </button>
        </div>
      </header>

      <div className={`dialog-stage ${phase}`}>
        <div className="orb" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <p className="dialog-phase">{PHASE_LABEL[phase]}</p>
        {phase === 'error' && (
          <>
            <p className="dialog-error">{error}</p>
            <button className="primary" onClick={start}>
              Try again
            </button>
          </>
        )}
      </div>

      <div className="dialog-log" ref={log}>
        {turns.length === 0 && <p className="muted dialog-hint">Say “repeat” to hear a question again, or “stop” to end.</p>}
        {turns.map((t) => (
          <div key={t.id} className={`bubble ${t.who}`}>
            {t.rating && <span className={`grade r${t.rating}`}>{RATINGS[t.rating - 1].label}</span>}
            {t.text}
          </div>
        ))}
        {phase === 'listening' && <div className="bubble you live">{heard || '…'}</div>}
      </div>

      {phase === 'listening' && (
        <div className="dialog-controls">
          <button className="primary" onClick={() => void window.api.dialogStopListening()} title="Space">
            Done answering
          </button>
          <button onClick={() => answerWith("I don't know")}>I don't know</button>
          <input
            value={typed}
            placeholder="…or type your answer and press Enter"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && typed.trim()) {
                answerWith(typed)
                setTyped('')
              }
            }}
          />
        </div>
      )}

      {item && imagesIn(item.card.front).length > 0 && ['thinking', 'speaking', 'listening'].includes(phase) && (
        <div className="flashcard small">
          <CardContent content={item.card.front} side="front" />
        </div>
      )}

      {((phase === 'feedback' && grade) || phase === 'selfgrade') && item && (
        <>
          <div className="answer-buttons">
            {RATINGS.map(({ rating: r, label }) => (
              <button key={r} className={`answer r${r} ${chosen === r ? 'chosen' : ''}`} onClick={() => choose(r)}>
                <small>{item.intervals[r - 1]}</small>
                <span>{label}</span>
                <kbd>{r}</kbd>
              </button>
            ))}
          </div>
          <button className="link-button" onClick={() => setShowCard(!showCard)}>
            {showCard ? 'Hide the card' : 'Show the card'}
          </button>
          {showCard && (
            <div className="flashcard small">
              <CardContent content={item.card.front} side="front" />
              <hr />
              <CardContent content={item.card.back} side="back" />
            </div>
          )}
        </>
      )}

      {phase === 'done' && (
        <div className="row-actions center">
          <button className="primary" onClick={onDone}>
            Back to deck
          </button>
        </div>
      )}
    </div>
  )
}
