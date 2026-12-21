import { Fragment, useEffect, useRef, useState, type ComponentType, type CSSProperties } from 'react'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  LaptopIcon,
  LayersIcon,
  LockIcon,
  NotebookPenIcon,
  PlayIcon,
  SmartphoneIcon,
  Volume2Icon,
  VolumeXIcon
} from 'lucide-react'
import styles from '../css/Onboarding.module.css'
import { SCENE_MS, SCENES, type SceneKind } from '../onboarding'
import { createSoundtrack, type Soundtrack } from '../onboardingSound'
import { Button } from './shadcn/button'
import { Logo } from './Icons'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './shadcn/dialog'

const reducedMotion = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const delay = (i: number): CSSProperties => ({ animationDelay: `${i * 80}ms` })

function Hello() {
  return (
    <div className={styles.hello}>
      <span className={styles.ring} />
      <span className={`${styles.ring} ${styles.ringLate}`} />
      <span className={styles.brain}>
        <Logo />
      </span>
    </div>
  )
}

const RATINGS = [
  { label: 'Again', className: styles.again },
  { label: 'Hard', className: styles.hard },
  { label: 'Good', className: styles.good },
  { label: 'Easy', className: styles.easy }
]

function Study() {
  return (
    <div className={styles.study}>
      <div className={styles.flip}>
        <div className={styles.front}>Ciao</div>
        <div className={styles.back}>Hello</div>
      </div>
      <div className={styles.ratings}>
        {RATINGS.map((rating, i) => (
          <span key={rating.label} className={`${styles.rating} ${rating.className}`} style={delay(i + 7)}>
            {rating.label}
          </span>
        ))}
      </div>
    </div>
  )
}

const SPACE_COLORS = [styles.sky, styles.mint, styles.peach, styles.lilac, styles.sun, styles.sky]

function Spaces() {
  return (
    <div className={styles.board}>
      {SPACE_COLORS.map((color, i) => (
        <span key={i} className={`${styles.tile} ${color}`} style={delay(i)}>
          {i % 3 === 0 ? <LayersIcon /> : i % 3 === 1 ? <NotebookPenIcon /> : null}
        </span>
      ))}
    </div>
  )
}

function Notes() {
  return (
    <div className={styles.notes}>
      <div className={styles.page}>
        <FileTextIcon className={styles.pageIcon} />
        {[90, 70, 82, 55, 76].map((width, i) => (
          <span key={i} className={`${styles.line} ${i === 2 ? styles.marked : ''}`} style={{ ...delay(i), width: `${width}%` }} />
        ))}
      </div>
      <div className={styles.madeCard} style={delay(8)}>
        <LayersIcon />
      </div>
    </div>
  )
}

function Devices() {
  return (
    <div className={styles.devices}>
      <LaptopIcon className={styles.device} strokeWidth={1.4} />
      <div className={styles.wire}>
        {[0, 1, 2].map((i) => (
          <span key={i} className={styles.packet} style={{ animationDelay: `${i * 360}ms` }} />
        ))}
        <LockIcon className={styles.lock} />
      </div>
      <SmartphoneIcon className={styles.device} strokeWidth={1.4} />
    </div>
  )
}

const SPARKS = Array.from({ length: 16 }, (_, i) => i)

/** A flash of light and sparks flying out from the middle, each time a scene begins. */
function Burst() {
  return (
    <div className={styles.burst} aria-hidden="true">
      <span className={styles.flash} />
      {SPARKS.map((i) => (
        <span key={i} className={styles.spark} style={{ '--angle': `${(360 / SPARKS.length) * i}deg`, '--reach': `${10 + (i % 3) * 4}rem` } as CSSProperties} />
      ))}
    </div>
  )
}

/** The title word by word, each one landing a moment after the last. */
function Words({ text }: { text: string }) {
  return text.split(' ').map((word, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className={styles.word} style={{ animationDelay: `${120 + i * 70}ms` }}>
        {word}
      </span>
    </Fragment>
  ))
}

const PICTURES: Record<SceneKind, ComponentType> = { hello: Hello, study: Study, spaces: Spaces, notes: Notes, devices: Devices }

/**
 * The introduction over the app the first time it opens: a short film of scenes with a soundtrack. It starts with
 * a click, as a browser plays sound only after one, and can be skipped at any time.
 */
/** `onFinish`: watched to the end, and on to the tour; `onClose`: skipped. */
export function Onboarding({ onClose, onFinish = onClose }: { onClose: () => void; onFinish?: () => void }) {
  const [started, setStarted] = useState(false)
  const [at, setAt] = useState(0)
  const [muted, setMuted] = useState(false)
  const [paused, setPaused] = useState(reducedMotion)
  const sound = useRef<Soundtrack | null>(null)
  const last = at === SCENES.length - 1
  const scene = SCENES[at]
  const Picture = PICTURES[scene.kind]

  useEffect(() => () => sound.current?.stop(), [])

  const shownScene = useRef(0)
  useEffect(() => {
    if (!started || shownScene.current === at) return
    shownScene.current = at
    sound.current?.whoosh()
    if (last) sound.current?.finale()
  }, [started, at, last])

  useEffect(() => {
    if (!started || paused || last) return
    const timer = setTimeout(() => setAt((i) => i + 1), SCENE_MS)
    return () => clearTimeout(timer)
  }, [started, paused, last, at])

  const start = (): void => {
    sound.current ??= createSoundtrack()
    sound.current.start()
    setStarted(true)
  }
  const go = (to: number): void => setAt(Math.max(0, Math.min(SCENES.length - 1, to)))
  const toggleSound = (): void => {
    sound.current?.setMuted(!muted)
    setMuted(!muted)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={styles.overlay}
        aria-modal="true"
        // only Escape and its own buttons close it: a click or focus elsewhere in the app must not end it
        onInteractOutside={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (!started) return
          if (e.key === 'ArrowRight') go(at + 1)
          else if (e.key === 'ArrowLeft') go(at - 1)
          else return
          e.preventDefault()
        }}
      >
        <div className={styles.glow} aria-hidden="true" />
        {!started ? (
          <div className={styles.intro}>
            <span className={styles.badge}>
              <Logo />
            </span>
            <DialogTitle className={styles.title}>Welcome to BrainSpace</DialogTitle>
            <DialogDescription className={styles.text}>A one-minute introduction, with sound.</DialogDescription>
            <button type="button" className={styles.play} onClick={start} aria-label="Play the introduction" autoFocus>
              <PlayIcon />
            </button>
            <Button variant="ghost" onClick={onClose}>
              Skip the introduction
            </Button>
          </div>
        ) : (
          <>
            <div className={styles.progress}>
              {SCENES.map((s, i) => (
                <button
                  key={s.kind}
                  type="button"
                  className={styles.segment}
                  aria-label={`Scene ${i + 1}: ${s.title}`}
                  aria-current={i === at ? 'step' : undefined}
                  onClick={() => go(i)}
                >
                  <span
                    key={i === at ? `${at}-${paused}` : i}
                    className={`${styles.fill} ${i < at ? styles.done : ''} ${i === at && !paused ? styles.running : ''} ${i === at && paused ? styles.done : ''}`}
                    style={{ animationDuration: `${SCENE_MS}ms` }}
                  />
                </button>
              ))}
            </div>
            <Burst key={`burst-${scene.kind}`} />
            <div key={scene.kind} className={styles.scene}>
              <div className={styles.picture} aria-hidden="true">
                <Picture />
              </div>
              <DialogTitle className={styles.title} aria-label={scene.title}>
                <Words text={scene.title} />
              </DialogTitle>
              <DialogDescription className={styles.text}>{scene.text}</DialogDescription>
              {last && (
                <Button className={styles.finish} onClick={onFinish} autoFocus>
                  Show me around
                </Button>
              )}
            </div>
            <div className={styles.controls}>
              <Button variant="ghost" size="icon" onClick={toggleSound} aria-label={muted ? 'Turn the sound on' : 'Turn the sound off'}>
                {muted ? <VolumeXIcon /> : <Volume2Icon />}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setPaused(!paused)}>
                {paused ? 'Play' : 'Pause'}
              </Button>
              <span className={styles.spacer} />
              <Button variant="ghost" size="icon" onClick={() => go(at - 1)} disabled={at === 0} aria-label="Previous scene">
                <ChevronLeftIcon />
              </Button>
              {!last && (
                <>
                  <Button variant="ghost" size="icon" onClick={() => go(at + 1)} aria-label="Next scene">
                    <ChevronRightIcon />
                  </Button>
                  <Button variant="outline" onClick={onClose}>
                    Skip
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
