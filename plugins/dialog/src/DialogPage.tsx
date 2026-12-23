import { useEffect, useRef, useState } from 'react'
import type { Counts, StudyItem } from '../../../src/shared/api'
import { imageRefs } from '../../../src/shared/cardHtml'
import type { Rating } from '../../../src/shared/scheduler'
import type { PageProps, PluginUiApi } from '../../../src/shared/pluginUi'
import { CardContent } from '@/components/CardContent'
import { Button } from '@/components/shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/shadcn/select'
import { errorMessage } from '@/util'
import { dialogClient } from './client'
import styles from './dialog.module.css'
import { loadVoices, localeOf, speak, stopSpeaking } from './speech'
import { DIALOG_LANGUAGES, type DialogExchange, type DialogGrade, type DialogLanguage, type DialogQuestion, type DialogStatus } from './types'

// The dialog mode: reads each due card aloud as a question (worded by an OpenAI model), listens to the answer with
// macOS speech recognition, grades it, says what was right or missing, and schedules the card with that grade. The
// grade can be changed with the buttons until the next card starts.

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
export function commandOf(answer: string): 'repeat' | 'stop' | null {
  const a = answer.trim().toLowerCase().replace(/[.!?,]/g, '')
  if (/^(wiederholen|wiederhole|nochmal|noch mal|noch einmal|bitte wiederholen|repeat|repeat that|say that again|again please)$/.test(a)) return 'repeat'
  if (/^(stopp|stop|beenden|ende|aufhören|end|quit)$/.test(a)) return 'stop'
  return null
}

/** A spoken grade, when grading oneself. */
export function ratingOf(said: string): Rating | null {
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

const DEFAULT_LANGUAGE = 'default'

export function DialogPage({ api, host, params }: PageProps & { api: PluginUiApi }) {
  const deckId = Number(params.deckId)
  const deckName = host.decks.find((d) => d.id === deckId)?.name ?? ''
  const client = useRef(dialogClient(api)).current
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

  const say = (who: Turn['who'], text: string, r?: Rating): void => setTurns((t) => [...t, { id: nextTurn.current++, who, text, rating: r }])

  const talk = (text: string): Promise<void> => speak(client, text, language.current, statusRef.current!)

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
      let answer = await client.listen(localeOf(q.language))
      setHeard('')
      if (!alive()) return null
      if (override.current !== null) answer = override.current
      const command = override.current === null ? commandOf(answer) : null
      if (command === 'stop') {
        host.closePage()
        return null
      }
      if (command === 'repeat') continue
      if (!answer.trim() && tries++ === 0) {
        await talk(HEARD_NOTHING[q.language] ?? HEARD_NOTHING.en)
        if (!alive()) return null
        continue
      }
      say('you', answer.trim() || '…')
      const hasImages = imageRefs(card.card.front + card.card.back).length > 0
      // the answer is (partly) an image the model is not shown: the student grades it
      if (imageRefs(card.card.back).length > 0 && !statusRef.current!.sendImages) {
        setShowCard(true)
        const r = await gradeYourself(token, q.language)
        if (r === null) return null
        say('tutor', 'Graded by you', r)
        history.current.push({ question: q.question, answer: answer.trim(), feedback: '(graded by the student)', rating: r })
        return r
      }
      setPhase('grading')
      const g = await client.grade(card.card.id, q.question, answer)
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
      const said = tries < 2 ? await client.listen(localeOf(lang)) : await new Promise<string>((r) => (skipPause.current = () => r('')))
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
        const session = await api.app.study(deckId)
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
          q = await client.question(card.card.id, deckId, history.current.slice(-6))
          questions.current.set(card.card.id, q)
          if (!alive()) return
          say('tutor', q.question)
        }
        language.current = q.language
        const r = await askCard(token, card, q)
        if (r === null || !alive()) return
        const { leech } = await api.app.answer(card.card.id, r, Date.now() - shownAt)
        if (leech) host.notify('Leech: this card keeps being forgotten, so it got the tag “leech”.')
        questions.current.delete(card.card.id)
        void host.reload()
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
    stopSpeaking(client)
    client.stopListening().catch(() => {})
  }

  useEffect(() => {
    let live = true
    void (async () => {
      const [s, own] = await Promise.all([client.status(), client.deckLanguage(deckId), loadVoices()])
      if (!live) return
      setDeckLanguage(own)
      statusRef.current = s
      setStatus(s)
      if (s.hasKey && s.speechAvailable) start()
    })().catch((e) => host.notify(errorMessage(e), 'error'))
    const off = client.onListening((e) => {
      if (e.type === 'partial') setHeard(e.text)
    })
    return () => {
      live = false
      off()
      halt()
    }
    // a new run starts only for another deck
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckId])

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' })
  }, [turns, heard])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (e.key === 'Escape') host.closePage()
      else if ((phase === 'feedback' || phase === 'selfgrade') && ['1', '2', '3', '4'].includes(e.key)) choose(Number(e.key) as Rating)
      else if (e.key === ' ' && phase === 'listening') {
        e.preventDefault()
        client.stopListening().catch(() => {})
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
    stopSpeaking(client)
    skipPause.current()
    if (phase === 'selfgrade') client.stopListening().catch(() => {})
  }

  const answerWith = (text: string): void => {
    override.current = text
    client.stopListening().catch(() => {})
  }

  const changeLanguage = (value: string): void => {
    const next = value === DEFAULT_LANGUAGE ? null : (value as DialogLanguage)
    setDeckLanguage(next)
    void (async () => {
      await client.setDeckLanguage(deckId, next)
      // ask the current card again, in the new language
      questions.current.clear()
      if (phase !== 'done') {
        halt()
        start()
      }
    })()
  }

  if (!status) return <div className="page" />

  if (!status.hasKey || !status.speechAvailable) {
    return (
      <div className="page study">
        <div className="panel done">
          <h2>Dialog mode needs a little setup</h2>
          {!status.hasKey && (
            <p className="muted">
              The questions are worded and your answers checked by an OpenAI model. Add your own API key in Settings › Dialog mode.
            </p>
          )}
          {!status.speechAvailable && (
            <p className="muted">
              Speech recognition uses macOS’s own. Its helper is built with the plug-in on a Mac with the Xcode command line tools (pnpm plugins:build).
            </p>
          )}
          <div className="row-actions">
            <Button variant="outline" onClick={() => host.closePage()}>
              Back to deck
            </Button>
            {!status.hasKey && <Button onClick={() => host.openSettings()}>Open Settings</Button>}
          </div>
        </div>
      </div>
    )
  }

  const busy = phase !== 'paused' && phase !== 'done' && phase !== 'error'
  const defaultLabel = DIALOG_LANGUAGES.find(([l]) => l === status.language)?.[1]
  return (
    <div className={`page study ${styles.mode}`}>
      <header className="study-header">
        <div>
          <h1>{deckName}</h1>
          {counts && (
            <div className="counts">
              {([['new', 'New'], ['learning', 'Learning'], ['review', 'Reviews']] as const).map(([key, label]) => (
                <div key={key} className={`count ${key} ${item?.queue === key ? 'active' : ''}`}>
                  <b>{counts[key]}</b>
                  <span>{label}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="row-actions">
          <Select value={deckLanguage ?? DEFAULT_LANGUAGE} onValueChange={changeLanguage}>
            <SelectTrigger className={styles.language} title="The language this deck is asked in (its subdecks too)">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_LANGUAGE}>Language: default ({defaultLabel})</SelectItem>
              {DIALOG_LANGUAGES.map(([l, label]) => (
                <SelectItem key={l} value={l}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {busy ? (
            <Button
              variant="outline"
              onClick={() => {
                halt()
                setPhase('paused')
              }}
            >
              Pause
            </Button>
          ) : (
            phase === 'paused' && <Button onClick={start}>Continue</Button>
          )}
          <Button variant="outline" onClick={() => host.closePage()} title="Stop and go back to the deck (Esc)">
            End
          </Button>
        </div>
      </header>

      <div className={`${styles.stage} ${styles[phase]}`}>
        <div className={styles.orb} aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <p className={styles.phase}>{PHASE_LABEL[phase]}</p>
        {phase === 'error' && (
          <>
            <p className={styles.errorText}>{error}</p>
            <Button onClick={start}>Try again</Button>
          </>
        )}
      </div>

      <div className={styles.log} ref={log}>
        {turns.length === 0 && <p className={`muted ${styles.hint}`}>Say “repeat” to hear a question again, or “stop” to end.</p>}
        {turns.map((t) => (
          <div key={t.id} className={`${styles.bubble} ${styles[t.who]}`}>
            {t.rating && <span className={`${styles.grade} ${styles[`r${t.rating}`]}`}>{RATINGS[t.rating - 1].label}</span>}
            {t.text}
          </div>
        ))}
        {phase === 'listening' && <div className={`${styles.bubble} ${styles.you} ${styles.live}`}>{heard || '…'}</div>}
      </div>

      {phase === 'listening' && (
        <div className={styles.controls}>
          <Button onClick={() => void client.stopListening()} title="Space">
            Done answering
          </Button>
          <Button variant="outline" onClick={() => answerWith("I don't know")}>
            I don't know
          </Button>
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

      {item && imageRefs(item.card.front).length > 0 && ['thinking', 'speaking', 'listening'].includes(phase) && (
        <div className={`flashcard ${styles.card}`}>
          <CardContent content={item.card.front} side="front" />
        </div>
      )}

      {((phase === 'feedback' && grade) || phase === 'selfgrade') && item && (
        <>
          <div className="answer-buttons">
            {RATINGS.map(({ rating: r, label }) => (
              <button key={r} className={`answer r${r} ${chosen === r ? styles.chosen : ''}`} onClick={() => choose(r)}>
                <small>{item.intervals[r - 1]}</small>
                <span>{label}</span>
                <kbd>{r}</kbd>
              </button>
            ))}
          </div>
          <Button variant="link" className={styles.center} onClick={() => setShowCard(!showCard)}>
            {showCard ? 'Hide the card' : 'Show the card'}
          </Button>
          {showCard && (
            <div className={`flashcard ${styles.card}`}>
              <CardContent content={item.card.front} side="front" />
              <hr />
              <CardContent content={item.card.back} side="back" />
            </div>
          )}
        </>
      )}

      {phase === 'done' && (
        <div className={`row-actions ${styles.center}`}>
          <Button onClick={() => host.closePage()}>Back to deck</Button>
        </div>
      )}
    </div>
  )
}
