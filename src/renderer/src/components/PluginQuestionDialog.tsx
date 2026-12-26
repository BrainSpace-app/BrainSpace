import { useEffect, useId, useState } from 'react'
import type { PluginQuestion } from '../../../shared/plugins'
import styles from '../css/PluginQuestionDialog.module.css'
import { Modal } from './Modal'
import { Button } from './shadcn/button'

const ACCIDENTAL_CLICK_MS = 600

export function PluginQuestionDialog() {
  const [question, setQuestion] = useState<PluginQuestion | null>(null)

  useEffect(() => {
    let outdated = false
    const stop = window.api.onPluginQuestion((next) => {
      outdated = true
      setQuestion(next)
    })
    void window.api.pluginQuestion().then((open) => {
      if (!outdated) setQuestion(open)
    })
    return () => {
      outdated = true
      stop()
    }
  }, [])

  if (!question) return null
  const answer = (allowed: boolean): void => {
    setQuestion(null)
    void window.api.answerPluginQuestion(question.id, allowed)
  }
  return <Question key={question.id} question={question} onAnswer={answer} />
}

function Question({ question, onAnswer }: { question: PluginQuestion; onAnswer: (allowed: boolean) => void }) {
  const textId = useId()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setReady(true), ACCIDENTAL_CLICK_MS)
    return () => clearTimeout(timer)
  }, [])

  return (
    <Modal
      title={question.title}
      className={styles.dialog}
      keepOpen
      onClose={() => onAnswer(false)}
      footer={
        <>
          <span className="spacer" />
          <Button type="button" variant="outline" autoFocus aria-describedby={textId} onClick={() => onAnswer(false)}>
            Don&apos;t allow
          </Button>
          <Button type="button" variant="destructive" disabled={!ready} aria-describedby={textId} onClick={() => onAnswer(true)}>
            {question.action}
          </Button>
        </>
      }
    >
      <p id={textId} className={styles.text}>
        {question.text}
      </p>
    </Modal>
  )
}
