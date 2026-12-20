import { PencilIcon, SearchIcon, Trash2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import styles from '../css/IgnoredWords.module.css'
import { addWords, removeWord, renameWord, searchWords } from '../ignoredWords'
import { Modal, useDiscardQuestion } from './Modal'
import { DialogButtons, IconButton } from './ui'

/**
 * The card graph's ignored words: add (several at once), search, change and remove them. Nothing is saved until Save,
 * as each change makes the graph anew.
 */
export function IgnoredWordsDialog({ words, onSave, onClose }: { words: string[]; onSave: (words: string[]) => void; onClose: () => void }) {
  const [list, setList] = useState(words)
  const [adding, setAdding] = useState('')
  const [query, setQuery] = useState('')
  // the word being changed, and what it is being changed to
  const [editing, setEditing] = useState<{ word: string; text: string } | null>(null)
  // Escape leaves the field, which would otherwise keep the change
  const cancelled = useRef(false)
  const shown = searchWords(list, query)
  const dirty = adding.trim() !== '' || list.join('\n') !== words.join('\n')
  const { close, question } = useDiscardQuestion(dirty, onClose)

  const add = (): void => {
    setList(addWords(list, adding))
    setAdding('')
  }
  const startEditing = (word: string): void => {
    cancelled.current = false
    setEditing({ word, text: word })
  }
  const finishEditing = (): void => {
    if (editing && !cancelled.current) setList(renameWord(list, editing.word, editing.text))
    cancelled.current = false
    setEditing(null)
  }

  return (
    <Modal
      title="Ignored words"
      onClose={() => close()}
      keepOpen={dirty}
      notice={question}
      footer={<DialogButtons onCancel={() => close()} onConfirm={() => onSave(list)} />}
    >
      <p className={styles.help}>
        Words the card graph leaves out of topic names and of comparing cards by words, such as course names or
        abbreviations. Other forms of a word are left out too: “Vorlesung” also leaves out “Vorlesungen”.
      </p>
      <form
        className={styles.add}
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          placeholder="Add words, e.g. cer, ski"
          aria-label="Words to add"
          autoFocus
        />
        <button type="submit" disabled={!adding.trim()}>
          Add
        </button>
      </form>
      <label className={`search ${styles.search}`}>
        <SearchIcon size={18} />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search ignored words" />
      </label>
      <ul className={styles.list}>
        {shown.map((word) => (
          <li key={word} className={styles.row}>
            {editing?.word === word ? (
              <input
                className={styles.edit}
                value={editing.text}
                onChange={(e) => setEditing({ word, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') finishEditing()
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    cancelled.current = true
                    setEditing(null)
                  }
                }}
                onBlur={finishEditing}
                aria-label={`Change ${word}`}
                autoFocus
              />
            ) : (
              <button className={styles.word} onClick={() => startEditing(word)} title="Change">
                {word}
              </button>
            )}
            <IconButton small icon={<PencilIcon size={18} />} title={`Change ${word}`} onClick={() => startEditing(word)} />
            <IconButton small icon={<Trash2Icon size={18} />} title={`Remove ${word}`} onClick={() => setList(removeWord(list, word))} />
          </li>
        ))}
      </ul>
      <p className={styles.count}>
        {list.length === 0
          ? 'No ignored words yet.'
          : query && shown.length === 0
            ? `None of the ${list.length} words contains “${query.trim()}”.`
            : `${shown.length === list.length ? list.length : `${shown.length} of ${list.length}`} ${list.length === 1 ? 'word' : 'words'}`}
      </p>
    </Modal>
  )
}
