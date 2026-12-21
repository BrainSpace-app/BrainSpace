import { useEffect, useLayoutEffect, useState, type CSSProperties } from 'react'
import { XIcon } from 'lucide-react'
import styles from '../css/Tour.module.css'
import { shownSteps, tourTarget, TOUR_STEPS, type TourStep } from '../tour'
import { Button } from './shadcn/button'
import { Popover, PopoverAnchor, PopoverContent } from './shadcn/popover'

const PAD = 6

const frameOf = (element: HTMLElement): CSSProperties => {
  const r = element.getBoundingClientRect()
  return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 }
}

/** Points out where things are, one element of the app after another, with the rest of the window dimmed. */
export function Tour({ onClose, steps = TOUR_STEPS }: { onClose: () => void; steps?: readonly TourStep[] }) {
  const [shown] = useState(() => shownSteps(steps))
  const [at, setAt] = useState(0)
  const [frame, setFrame] = useState<CSSProperties | null>(null)
  const step = shown[at]
  const last = at === shown.length - 1

  useLayoutEffect(() => {
    if (!step) return
    tourTarget(step.target)?.scrollIntoView({ block: 'nearest' })
    const place = (): void => {
      const element = tourTarget(step.target)
      if (element) setFrame(frameOf(element))
      else onClose()
    }
    place()
    const sidebarToggle = new MutationObserver(place)
    sidebarToggle.observe(document.documentElement, { attributes: true, attributeFilter: ['data-sidebar-hidden'] })
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      sidebarToggle.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [step, onClose])

  useEffect(() => {
    if (!step) onClose()
  }, [step, onClose])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') setAt((i) => Math.min(i + 1, shown.length - 1))
      else if (e.key === 'ArrowLeft') setAt((i) => Math.max(i - 1, 0))
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [shown.length, onClose])

  if (!step || !frame) return null

  return (
    <div className={styles.tour}>
      <div className={styles.blocker} />
      <Popover open>
        <PopoverAnchor asChild>
          <div className={styles.spotlight} style={frame} />
        </PopoverAnchor>
        <PopoverContent
          className={styles.card}
          side="right"
          align="start"
          sideOffset={14}
          collisionPadding={16}
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={onClose}
          aria-labelledby="tour-title"
        >
          <div className={styles.head}>
            <span className={styles.count}>
              {at + 1} of {shown.length}
            </span>
            <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="End the tour">
              <XIcon />
            </Button>
          </div>
          <h3 id="tour-title" className={styles.title}>
            {step.title}
          </h3>
          <p className={styles.text}>{step.text}</p>
          <div className={styles.buttons}>
            {at > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setAt(at - 1)}>
                Back
              </Button>
            )}
            <Button size="sm" onClick={() => (last ? onClose() : setAt(at + 1))} autoFocus>
              {last ? 'Done' : 'Next'}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
