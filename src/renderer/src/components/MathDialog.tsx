import { useRef, useState, type KeyboardEvent } from 'react'
import { MathView } from './MathView'
import { Modal, useDiscardQuestion } from './Modal'
import { keys } from '../platform'

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// comment | \command or \symbol | braces | ^ _ & | numbers
const TOKEN = /(%[^\n]*)|(\\[a-zA-Z]+|\\.)|([{}[\]])|([\^_&])|(\d+(?:\.\d+)?)/g
const CLASSES = ['tex-comment', 'tex-command', 'tex-brace', 'tex-operator', 'tex-number']

/** TeX source as HTML with a span per token. */
function highlight(tex: string): string {
  let out = ''
  let last = 0
  for (const m of tex.matchAll(TOKEN)) {
    out += escapeHtml(tex.slice(last, m.index))
    const kind = m.slice(1).findIndex((g) => g !== undefined)
    out += `<span class="${CLASSES[kind]}">${escapeHtml(m[0])}</span>`
    last = m.index + m[0].length
  }
  // the trailing newline keeps the last line's height when the text ends with one
  return out + escapeHtml(tex.slice(last)) + '\n'
}

/** A textarea over a highlighted copy of its text: the text is transparent, the caret is not. */
function TexInput({ value, onChange, onSubmit }: { value: string; onChange: (v: string) => void; onSubmit: () => void }) {
  const pre = useRef<HTMLPreElement>(null)
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      onSubmit()
    }
  }
  return (
    <div className="tex-input">
      <pre ref={pre} aria-hidden dangerouslySetInnerHTML={{ __html: highlight(value) }} />
      <textarea
        autoFocus
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        value={value}
        placeholder="\frac{a}{b}"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (pre.current) pre.current.scrollTop = e.currentTarget.scrollTop
        }}
      />
    </div>
  )
}

/** Edits one formula: TeX with highlighting, and the typeset result as you type. */
export function MathDialog({
  tex: initialTex,
  display: initialDisplay,
  isNew,
  onSave,
  onDelete,
  onCancel
}: {
  tex: string
  display: boolean
  isNew: boolean
  onSave: (tex: string, display: boolean) => void
  onDelete: () => void
  onCancel: () => void
}) {
  const [tex, setTex] = useState(initialTex)
  const [display, setDisplay] = useState(initialDisplay)
  const save = (): void => (tex.trim() ? onSave(tex.trim(), display) : onDelete())
  const dirty = tex !== initialTex || display !== initialDisplay
  const { close, question } = useDiscardQuestion(dirty, onCancel)

  return (
    <Modal
      title={isNew ? 'Insert formula' : 'Edit formula'}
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
        <TexInput value={tex} onChange={setTex} onSubmit={save} />
        <label className="check">
          <input type="checkbox" checked={display} onChange={(e) => setDisplay(e.target.checked)} />
          Display formula (on its own line, larger)
        </label>
        <div className="math-preview">
          {tex.trim() ? <MathView tex={tex} display={display} /> : <span className="muted small">Preview</span>}
        </div>
        <p className="muted small">
          LaTeX, e.g. <code>\mathbb{'{R}'}</code>, <code>x^2</code>, <code>\sum_{'{i=1}'}^n</code>. One backslash per command.
        </p>
      </div>
    </Modal>
  )
}
