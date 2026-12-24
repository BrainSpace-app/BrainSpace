import { Clock, Flag, Flame, Footprints, GraduationCap, Infinity as InfinityIcon, Minus, Plus, Repeat, Rocket, SlidersHorizontal, Sprout, type LucideIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { FolderOptions } from '../../../shared/api'
import { daysToStart, effortOf, minutesPerDay, paceOf, parseLimit, sameLimits, STUDY_PACES, type StudyPaceId } from '../../../shared/studyPace'
import styles from '../css/StudyPacePicker.module.css'
import { plural } from '../util'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'

const ICONS: Record<StudyPaceId, LucideIcon> = {
  gentle: Sprout,
  steady: Footprints,
  focused: Flame,
  sprint: Rocket,
  repeat: Repeat,
  free: InfinityIcon
}

const STONES = 15

export interface ExamGoal {
  title: string
  daysLeft: number
  newPerDay: number
}

const shownLimit = (limit: number | null): string => (limit === null ? 'All' : String(limit))

const limitsText = ({ newPerDay, reviewsPerDay }: FolderOptions): string =>
  `${shownLimit(newPerDay)} new · ${shownLimit(reviewsPerDay).toLowerCase()} reviews`

function Summary({ value, newCards, icon: Icon, name, description, playful }: { value: FolderOptions; newCards: number; icon: LucideIcon; name: string; description?: string; playful: boolean }) {
  const effort = effortOf(value)
  const minutes = minutesPerDay(value)
  const days = daysToStart(value, newCards)
  const reached = Math.round(effort * (STONES - 1))
  return (
    <div className={`${styles.summary} ${playful ? styles.playful : ''}`} aria-live="polite">
      <div className={styles.numbers}>
        <span className={styles.fresh}>
          <strong key={shownLimit(value.newPerDay)}>{shownLimit(value.newPerDay)}</strong> new
        </span>
        <span className={styles.reviews}>
          <strong key={shownLimit(value.reviewsPerDay)}>{shownLimit(value.reviewsPerDay)}</strong> reviews
        </span>
        <span className={styles.aDay}>a day at most</span>
      </div>
      <div className={styles.track} aria-hidden="true" style={{ '--effort': effort } as CSSProperties}>
        {Array.from({ length: STONES }, (_, i) => (
          <span key={i} className={`${styles.stone} ${i <= reached ? styles.passed : ''}`} />
        ))}
        <span className={styles.runner}>
          <Icon key={name} />
        </span>
      </div>
      <p className={styles.facts}>
        <strong>{name}</strong>
        {minutes === null && days === null && description && <span>{description}</span>}
        {minutes !== null && (
          <span title="A rough guess: 20 seconds for a new card, 8 for a review, and about 8 reviews a day for each new card a day">
            <Clock /> about {minutes} min a day
          </span>
        )}
        {days !== null && (
          <span>
            <Flag /> {newCards === 1 ? 'the new card' : `all ${newCards} new cards`} started in {plural(days, 'day')}
          </span>
        )}
      </p>
    </div>
  )
}

function PaceCard({ icon: Icon, name, description, limits, badge, chosen, disabled, onChoose }: { icon: LucideIcon; name: string; description: string; limits: FolderOptions; badge?: string; chosen: boolean; disabled: boolean; onChoose: () => void }) {
  return (
    <Button type="button" variant="outline" className={styles.card} aria-pressed={chosen} disabled={disabled} onClick={onChoose}>
      <span className={styles.icon}>
        <Icon />
      </span>
      <span className={styles.text}>
        <strong>{name}</strong>
        <span className={styles.description}>{description}</span>
        <span className={styles.limits}>{limitsText(limits)}</span>
      </span>
      {badge && <span className={styles.badge}>{badge}</span>}
    </Button>
  )
}

function LimitField({ label, value, step, disabled, onChange }: { label: string; value: number | null; step: number; disabled: boolean; onChange: (value: number | null) => void }) {
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <div className={styles.stepper}>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Fewer: ${label}`} disabled={disabled || !value} onClick={() => onChange(Math.max(0, (value ?? 0) - step))}>
          <Minus />
        </Button>
        <Input
          inputMode="numeric"
          aria-label={label}
          placeholder="No limit"
          value={value ?? ''}
          disabled={disabled}
          onChange={(event) => {
            const text = event.target.value
            const limit = parseLimit(text)
            if (limit !== null || !text.trim()) onChange(limit)
          }}
        />
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`More: ${label}`} disabled={disabled} onClick={() => onChange((value ?? 0) + step)}>
          <Plus />
        </Button>
      </div>
    </div>
  )
}

export function StudyPacePicker({
  value,
  onChange,
  newCards = 0,
  exam = null,
  playful = true,
  disabled = false
}: {
  value: FolderOptions
  onChange: (value: FolderOptions) => void
  newCards?: number
  exam?: ExamGoal | null
  playful?: boolean
  disabled?: boolean
}) {
  const examOptions = exam && { newPerDay: exam.newPerDay, reviewsPerDay: null }
  const forExam = examOptions !== null && sameLimits(examOptions, value)
  const pace = forExam ? null : paceOf(value)
  const name = forExam ? 'On time for the exam' : (pace?.name ?? 'Your own pace')
  const icon = forExam ? GraduationCap : pace ? ICONS[pace.id] : SlidersHorizontal
  return (
    <div className={styles.picker}>
      <Summary value={value} newCards={newCards} icon={icon} name={name} description={pace?.description} playful={playful} />
      <div className={styles.cards} role="group" aria-label="Pace">
        {exam && examOptions && (
          <PaceCard
            icon={GraduationCap}
            name="On time for the exam"
            description={`${plural(exam.newPerDay, 'new card')} a day starts them all before ${exam.title || 'the exam'}, in ${plural(exam.daysLeft, 'day')}.`}
            limits={examOptions}
            badge="For you"
            chosen={forExam}
            disabled={disabled}
            onChoose={() => onChange(examOptions)}
          />
        )}
        {STUDY_PACES.map(({ id, name: label, description, options }) => (
          <PaceCard
            key={id}
            icon={ICONS[id]}
            name={label}
            description={description}
            limits={options}
            badge={id === 'steady' && !exam ? 'Good start' : undefined}
            chosen={pace?.id === id}
            disabled={disabled}
            onChoose={() => onChange(options)}
          />
        ))}
      </div>
      <div className={styles.fields}>
        <LimitField label="New cards per day" value={value.newPerDay} step={5} disabled={disabled} onChange={(newPerDay) => onChange({ ...value, newPerDay })} />
        <LimitField label="Max reviews per day" value={value.reviewsPerDay} step={10} disabled={disabled} onChange={(reviewsPerDay) => onChange({ ...value, reviewsPerDay })} />
      </div>
    </div>
  )
}
