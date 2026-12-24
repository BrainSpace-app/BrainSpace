import { Bike, Bird, CalendarCheck, Footprints, GraduationCap, Plane, Rabbit, Rocket, Sailboat, Snail, TrainFront, Turtle, type LucideIcon } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { fromLocalDate } from '../../../shared/calendar'
import type { ExamCountdown, ExamEvent } from '../../../shared/exam'
import type { SpaceColor, SpaceLook } from '../../../shared/spaces'
import { timeText } from '../calendarText'
import styles from '../css/SpaceExamScene.module.css'
import { patternClass } from '../spaceLook'

export interface ExamLook extends SpaceLook {
  playful: boolean
}

const TRAVELERS: Record<SpaceColor, LucideIcon> = {
  plain: Footprints, sky: Plane, aqua: Sailboat, mint: Turtle, sun: Bike, sand: Snail, peach: Rabbit, rose: Bird, lilac: Rocket, slate: TrainFront
}
const STONES = 13
const LAST = STONES - 1

const wave = (stone: number): number => Math.sin((stone / LAST) * Math.PI * 3)
const slope = (stone: number): number => Math.cos((stone / LAST) * Math.PI * 3)
const at = (stone: number): CSSProperties => ({ '--x': stone / LAST, '--y': wave(stone), '--slope': slope(stone) }) as CSSProperties

function mood(countdown: ExamCountdown): string {
  if (countdown.state === 'today') return 'Good luck!'
  if (countdown.state === 'past') return 'You made it!'
  if (countdown.daysLeft === 1) return 'Tomorrow is the day!'
  if (countdown.daysLeft <= 7) return 'Final stretch!'
  if (countdown.daysLeft <= 30) return 'Keep it rolling!'
  return 'Plenty of time, nice and steady!'
}

function Leaf({ exam, countdown }: { exam: ExamEvent; countdown: ExamCountdown }) {
  const day = fromLocalDate(exam.date)
  return (
    <div className={styles.leaf}>
      <span className={styles.month}>{day.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</span>
      <p className={styles.days}>
        {countdown.state === 'ahead' ? (
          <>
            <strong>{countdown.daysLeft}</strong> <span>{countdown.daysLeft === 1 ? 'day left' : 'days left'}</span>
          </>
        ) : countdown.state === 'today' ? (
          <>
            <strong>{day.getDate()}</strong> <span>Exam today</span>
          </>
        ) : (
          <>
            <strong>{day.getDate()}</strong> <span>The exam was {countdown.daysAgo === 1 ? 'yesterday' : `${countdown.daysAgo} days ago`}</span>
          </>
        )}
      </p>
    </div>
  )
}

function Trail({ share, started, total, color, playful }: { share: number; started: number; total: number; color: SpaceColor; playful: boolean }) {
  const reached = share >= 1 ? LAST : Math.min(LAST - 1, Math.floor(share * LAST))
  const Traveler = TRAVELERS[color]
  const label = `${started} of ${total} cards started`
  return (
    <div className={styles.way}>
      <div className={styles.trail} role="progressbar" aria-label="Cards started before the exam" aria-valuemin={0} aria-valuemax={total} aria-valuenow={started} aria-valuetext={label}>
        {Array.from({ length: LAST }, (_, stone) => (
          <i key={stone} className={`${styles.stone} ${stone <= reached ? styles.done : ''}`} style={at(stone)} />
        ))}
        <span className={`${styles.goal} ${reached === LAST ? styles.arrived : ''}`} style={at(LAST)}>
          <GraduationCap />
        </span>
        {playful && reached < LAST && (
          <span className={styles.traveler} style={at(reached)}>
            <Traveler />
          </span>
        )}
      </div>
      <small>{label}</small>
    </div>
  )
}

export function SpaceExamScene({
  exam,
  countdown,
  inCalendar,
  started,
  total,
  look,
  tools
}: {
  exam: ExamEvent
  countdown: ExamCountdown
  inCalendar: boolean
  started: number
  total: number
  look: ExamLook
  tools: ReactNode
}) {
  const details = [fromLocalDate(exam.date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }), timeText(exam), exam.room].filter(Boolean).join(' · ')
  return (
    <div className={[styles.scene, styles[`color-${look.color}`], styles[`pattern-${look.pattern}`], patternClass(look.pattern), look.playful ? styles.playful : ''].filter(Boolean).join(' ')}>
      <Leaf exam={exam} countdown={countdown} />
      <div className={styles.story}>
        <div className={styles.head}>
          <div className={styles.about}>
            {look.playful && <p className={styles.mood}>{mood(countdown)}</p>}
            <p className={styles.when}>
              {inCalendar && <CalendarCheck role="img" aria-label="In the calendar" />}
              {details}
            </p>
          </div>
          {tools}
        </div>
        {total > 0 && <Trail share={started / total} started={started} total={total} color={look.color} playful={look.playful} />}
      </div>
    </div>
  )
}
