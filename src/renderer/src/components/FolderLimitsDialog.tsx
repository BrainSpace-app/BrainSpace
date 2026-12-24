import { useEffect, useMemo, useState } from 'react'
import type { FolderOptions } from '../../../shared/api'
import { toLocalDate } from '../../../shared/calendar'
import { examCountdown, examsToChoose } from '../../../shared/exam'
import { readSpaceDefaults } from '../../../shared/spaces'
import { useCalendar, useCalendarNow } from '../calendarStore'
import styles from '../css/FolderLimitsDialog.module.css'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import type { Notify } from '../util'
import { HelpLink } from './HelpLink'
import { Modal } from './Modal'
import { StudyPacePicker, type ExamGoal } from './StudyPacePicker'
import { DialogButtons } from './ui'

function useExamGoal(folder: string, newCards: number, notify: Notify): ExamGoal | null {
  const today = toLocalDate(useCalendarNow())
  const { events } = useCalendar(notify)
  return useMemo(() => {
    const exam = examsToChoose(folder, events, today)[0]
    const countdown = exam && examCountdown(today, exam.date, newCards)
    return countdown?.state === 'ahead' && countdown.newPerDay > 0 ? { title: exam.title, daysLeft: countdown.daysLeft, newPerDay: countdown.newPerDay } : null
  }, [events, folder, today, newCards])
}

export function FolderLimitsDialog({
  path,
  name,
  newCards = 0,
  notify,
  onClose,
  onSaved
}: {
  path: string
  name: string
  newCards?: number
  notify: Notify
  onClose: () => void
  onSaved: () => void
}) {
  const [options, setOptions] = useState<FolderOptions | null>(null)
  const [defaults] = useSetting('spaceDefaults', readSpaceDefaults)
  const exam = useExamGoal(path, newCards, notify)
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => setOptions(await window.api.getFolderOptions(path)))
  }, [path, run])

  const save = (): Promise<void> =>
    run(async () => {
      if (!options) return
      await window.api.setFolderOptions(path, options)
      onSaved()
      onClose()
    })

  return (
    <Modal
      title={`Daily limits of ${name}`}
      className={styles.dialog}
      actions={<HelpLink to="studying#deck-options" label="About the daily limits of a folder" />}
      onClose={onClose}
      footer={<DialogButtons onCancel={onClose} onConfirm={save} disabled={options === null} />}
    >
      {options && (
        <div className={styles.body}>
          <StudyPacePicker value={options} onChange={setOptions} newCards={newCards} exam={exam} playful={defaults.playful} />
          <p className={styles.note}>
            The limits count for all decks, subfolders and spaces in here together when you study them as one. Each deck keeps its own limits too.
          </p>
        </div>
      )}
    </Modal>
  )
}
