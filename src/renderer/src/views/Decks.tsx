import { useEffect, useState, type FormEvent } from 'react'
import type { DeckInfo, DeckOptions } from '../../../shared/api'
import { CountChips } from '../components/CountChips'
import { DangerButton, Modal } from '../components/Modal'
import { errorMessage, type Notify } from '../util'

export function Decks({
  decks,
  onStudy,
  reload,
  notify
}: {
  decks: DeckInfo[]
  onStudy: (id: number) => void
  reload: () => Promise<void>
  notify: Notify
}) {
  const [importing, setImporting] = useState(false)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<DeckInfo | null>(null)

  const run = async (fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const create = (e: FormEvent): void => {
    e.preventDefault()
    if (!name.trim()) return
    run(async () => {
      await window.api.createDeck(name)
      setName('')
      await reload()
    })
  }

  const importInto = (deck: DeckInfo): void => {
    run(async () => {
      const r = await window.api.importCsv(deck.id)
      if (!r) return
      const parts = [`${r.added} cards added`]
      if (r.duplicates) parts.push(`${r.duplicates} duplicates skipped`)
      if (r.skipped) parts.push(`${r.skipped} invalid rows skipped`)
      if (r.decksCreated) parts.push(`${r.decksCreated} decks created`)
      notify(parts.join(', '))
      await reload()
    })
  }

  const exportDecks = (deckId: number | null): void => {
    run(async () => {
      const r = await window.api.exportCsv(deckId)
      if (r) notify(`Exported ${r.count} cards`)
    })
  }

  return (
    <div className="page">
      <header className="page-header">
        <h1>Decks</h1>
        <form className="inline-form" onSubmit={create}>
          <input placeholder="New deck name" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="primary" disabled={!name.trim()}>
            Create
          </button>
        </form>
      </header>

      {decks.length === 0 && <p className="muted empty">No decks yet. Create one above.</p>}
      <ul className="deck-list">
        {decks.map((deck) => {
          const due = deck.counts.new + deck.counts.learning + deck.counts.review
          return (
            <li key={deck.id} className="deck-row">
              <div className="deck-main">
                <button className="link deck-name" onClick={() => onStudy(deck.id)}>
                  {deck.name}
                </button>
                <span className="muted">{deck.total} cards</span>
              </div>
              <CountChips counts={deck.counts} />
              <div className="row-actions">
                <button className="primary" disabled={due === 0} onClick={() => onStudy(deck.id)}>
                  Study
                </button>
                <button onClick={() => importInto(deck)}>Import</button>
                <button onClick={() => exportDecks(deck.id)}>Export</button>
                <button onClick={() => setEditing(deck)}>Options</button>
              </div>
            </li>
          )
        })}
      </ul>

      <section className="panel">
        <h2>Your data</h2>
        <button disabled={importing} onClick={() => {
          setImporting(true)
          void run(async () => {
            try {
              const result = await window.api.importApkg()
              if (result) {
                notify(`${result.added} cards imported, ${result.duplicates} duplicates, ${result.skipped} skipped`)
                await reload()
              }
            } finally { setImporting(false) }
          })
        }}>{importing ? 'Importing…' : 'Import Anki package (.apkg)'}</button>
        <p className="muted small">Imports note fields as new text cards into their original decks. The first field becomes the question; remaining fields become the answer. Templates, cloze rendering, media and review history are not imported.</p>
        <p className="muted">
          Everything is stored in one local file. Import accepts CSV, TSV and Anki text exports
          (columns: front, back, tags, deck).
        </p>
        <div className="row-actions left">
          <button onClick={() => exportDecks(null)}>Export all cards (CSV)</button>
          <button
            onClick={() =>
              run(async () => {
                const path = await window.api.backup()
                if (path) notify('Backup saved')
              })
            }
          >
            Back up database
          </button>
        </div>
        <p className="muted small">
          CSV export contains the cards only. A database backup also keeps scheduling and review history.
        </p>
      </section>

      {editing && (
        <DeckOptionsModal
          deck={editing}
          canDelete={decks.length > 1}
          notify={notify}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null)
            await reload()
          }}
        />
      )}
    </div>
  )
}

const stepsToText = (steps: number[]): string => steps.join(' ')
const textToSteps = (text: string): number[] =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)

function DeckOptionsModal({
  deck,
  canDelete,
  notify,
  onClose,
  onSaved
}: {
  deck: DeckInfo
  canDelete: boolean
  notify: Notify
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [importing, setImporting] = useState(false)
  const [name, setName] = useState(deck.name)
  const [options, setOptions] = useState<DeckOptions | null>(null)
  const [learn, setLearn] = useState('')
  const [relearn, setRelearn] = useState('')

  useEffect(() => {
    window.api.getDeckOptions(deck.id).then((o) => {
      setOptions(o)
      setLearn(stepsToText(o.learnSteps))
      setRelearn(stepsToText(o.relearnSteps))
    })
  }, [deck.id])

  const save = async (): Promise<void> => {
    if (!options) return
    try {
      if (name.trim() !== deck.name) await window.api.renameDeck(deck.id, name)
      await window.api.setDeckOptions(deck.id, {
        ...options,
        learnSteps: textToSteps(learn),
        relearnSteps: textToSteps(relearn)
      })
      await onSaved()
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const remove = async (): Promise<void> => {
    try {
      await window.api.deleteDeck(deck.id)
      await onSaved()
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const set = <K extends keyof DeckOptions>(key: K, value: DeckOptions[K]): void =>
    setOptions((o) => (o ? { ...o, [key]: value } : o))

  return (
    <Modal
      title="Deck options"
      onClose={onClose}
      footer={
        <>
          {canDelete && <DangerButton label="Delete deck" onConfirm={remove} />}
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save} disabled={!options}>
            Save
          </button>
        </>
      }
    >
      {options && (
        <div className="form-grid">
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="pair">
            <label>
              New cards per day
              <input
                type="number"
                min={0}
                value={options.newPerDay}
                onChange={(e) => set('newPerDay', Number(e.target.value))}
              />
            </label>
            <label>
              Max reviews per day
              <input
                type="number"
                min={0}
                value={options.reviewsPerDay}
                onChange={(e) => set('reviewsPerDay', Number(e.target.value))}
              />
            </label>
          </div>
          <div className="pair">
            <label>
              Learning steps (min)
              <input value={learn} onChange={(e) => setLearn(e.target.value)} placeholder="1 10" />
            </label>
            <label>
              Relearning steps (min)
              <input value={relearn} onChange={(e) => setRelearn(e.target.value)} placeholder="10" />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={options.fsrs} onChange={(e) => set('fsrs', e.target.checked)} />
            Use FSRS (otherwise classic SM-2)
          </label>
          {options.fsrs && (
            <label>
              Desired retention: {Math.round(options.desiredRetention * 100)}%
              <input
                type="range"
                min={0.7}
                max={0.99}
                step={0.01}
                value={options.desiredRetention}
                onChange={(e) => set('desiredRetention', Number(e.target.value))}
              />
              <span className="muted small">
                Higher means fewer forgotten cards but more reviews. 90% is a good default.
              </span>
            </label>
          )}
        </div>
      )}
    </Modal>
  )
}
