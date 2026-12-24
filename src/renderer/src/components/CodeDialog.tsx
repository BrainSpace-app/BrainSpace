import { useState, type KeyboardEvent } from 'react'
import { LANGUAGES } from '../code'
import { CodeView } from './CodeView'
import { Modal, useDiscardQuestion } from './Modal'
import { keys } from '../platform'

/** Edits one code block: the code, its language, and the highlighted result as you type. */
export function CodeDialog({
  code: initialCode,
  language: initialLanguage,
  isNew,
  onSave,
  onDelete,
  onCancel
}: {
  code: string
  language: string
  isNew: boolean
  onSave: (code: string, language: string) => void
  onDelete: () => void
  onCancel: () => void
}) {
  const [code, setCode] = useState(initialCode)
  const [language, setLanguage] = useState(initialLanguage)
  const save = (): void => (code.trim() ? onSave(code.replace(/\s+$/, ''), language) : onDelete())
  const dirty = code !== initialCode || language !== initialLanguage
  const { close, question } = useDiscardQuestion(dirty, onCancel)

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      save()
    } else if (e.key === 'Tab' && !e.shiftKey) {
      // Tab indents instead of leaving the field
      e.preventDefault()
      const box = e.currentTarget
      const { selectionStart: start, selectionEnd: end } = box
      setCode(code.slice(0, start) + '  ' + code.slice(end))
      requestAnimationFrame(() => box.setSelectionRange(start + 2, start + 2))
    }
  }

  const known = LANGUAGES.some(([id]) => id === language)
  return (
    <Modal
      title={isNew ? 'Insert code' : 'Edit code'}
      wide
      onClose={() => close()}
      keepOpen={dirty}
      notice={question}
      footer={
        <>
          {!isNew && (
            <button type="button" className="danger" onClick={onDelete}>
              Remove
            </button>
          )}
          <span className="spacer" />
          <button type="button" onClick={() => close()}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save}>
            {isNew ? 'Insert' : 'Save'}
            <kbd>{keys('⌘↵')}</kbd>
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label>
          Language
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {!known && <option value={language}>{language}</option>}
            {LANGUAGES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <textarea
          className="code-input"
          autoFocus
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          rows={10}
          value={code}
          placeholder="Paste or type code"
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="code-preview">
          {code.trim() ? <CodeView code={code} language={language} /> : <span className="muted small">Preview</span>}
        </div>
      </div>
    </Modal>
  )
}
