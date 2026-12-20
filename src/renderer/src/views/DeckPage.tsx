import { GraduationCapIcon, NetworkIcon, PlusIcon, ShareIcon } from 'lucide-react'
import { useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { CardList } from '../components/Cards'
import { BookmarkFilter } from '../components/Bookmark'
import { CountChips } from '../components/CountChips'
import { DeckLookModal, DeckOptionsModal } from '../components/DeckDialogs'
import { RowMenu, type MenuItem } from '../components/RowMenu'
import { DeckIcon } from '../components/ui'
import { Button } from '../components/shadcn/button'
import { exportCsv, importCsv } from '../data'
import { dueOf } from '../decks'
import { useRun } from '../hooks'
import { isMobile } from '../platform'
import { usePluginFormatItems } from '../plugins/formats'
import { PluginDeckActions, usePluginDeckMenu } from '../plugins/slots'
import { plural, type Notify } from '../util'

/**
 * A deck: its cards to look through and edit, what is due, and its actions. Studying, the options, sharing,
 * printing, forgetting and deleting are in its buttons and its ⋯ menu; arranging happens in spaces.
 */
export function DeckPage({
  deck,
  decks,
  version,
  onStudy,
  onGraph,
  onAdd,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onShareDeck,
  onExportDeck,
  reload,
  notify
}: {
  deck: DeckInfo
  decks: DeckInfo[]
  /** Changes whenever cards or decks changed. */
  version: number
  onStudy: (id: number) => void
  onGraph: (id: number) => void
  onAdd: (deckId: number) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  onPrintDeck: (deck: DeckInfo) => void
  /** Shares the deck with people through the sync server. */
  onShareDeck: (deck: DeckInfo) => void
  /** Opens the dialog to save the deck as a deck file, to share it. */
  onExportDeck: (deck: DeckInfo) => void
  reload: () => Promise<void>
  notify: Notify
}) {
  const [dialog, setDialog] = useState<'options' | 'look' | null>(null)
  const [query, setQuery] = useState('')
  const [count, setCount] = useState({ count: 0, more: false })
  const run = useRun(notify)
  const pluginFormats = usePluginFormatItems(deck.id, notify, reload)
  const pluginDeckMenu = usePluginDeckMenu(notify)
  const due = dueOf(deck)

  // CSV files, plug-in formats, the card graph and PDFs: not in the mobile app
  const desktopOnly = (items: MenuItem[]): MenuItem[] => (isMobile ? [] : items)
  const menu: MenuItem[] = [
    ['Icon & background…', () => setDialog('look')],
    ['Options…', () => setDialog('options')],
    ...desktopOnly([
      ['Import CSV…', () => run(() => importCsv(deck.id, notify, reload))],
      ['Export CSV…', () => run(() => exportCsv(deck.id, notify))],
      ...pluginFormats.imports,
      ...pluginFormats.exports,
      ...pluginDeckMenu(deck),
      ['Card graph', () => onGraph(deck.id)],
      ['Export deck file (.bsdeck)…', () => onExportDeck(deck)],
      ['Print as PDF…', () => onPrintDeck(deck)]
    ]),
    ['Forget & relearn…', () => onForgetDeck(deck)],
    ['Delete deck…', () => onDeleteDeck(deck), true]
  ]

  return (
    <div className="page wide">
      <header className="dash-header">
        <div className="dash-title">
          <h1>
            <button className="big-icon" title="Change icon & background" onClick={() => setDialog('look')}>
              <DeckIcon deck={deck} className="" />
            </button>
            {deck.name}
          </h1>
          <span className="muted">{plural(deck.total, 'card')}</span>
        </div>
        <div className="row-actions dash-actions">
          <Button disabled={due === 0} title={due === 0 ? (deck.total === 0 ? 'Add cards to study them' : 'Nothing is due right now') : undefined} onClick={() => onStudy(deck.id)}>
            <GraduationCapIcon /> {due > 0 ? `Study ${plural(due, 'card')}` : 'Study'}
          </Button>
          <Button variant="outline" onClick={() => onAdd(deck.id)}>
            <PlusIcon /> Add cards
          </Button>
          <PluginDeckActions deck={deck} notify={notify} />
          {/* the card graph compares cards in the main process's workers and plug-ins */}
          {deck.total > 1 && !isMobile && (
            <button className="with-icon" onClick={() => onGraph(deck.id)} title="See which cards are alike, grouped into topics">
              <NetworkIcon size={15} /> Graph
            </button>
          )}
          <button className="with-icon" onClick={() => onShareDeck(deck)} title="Share the deck with other people through a BrainSpace sync server: they get every change">
            <ShareIcon size={18} /> Share
          </button>
          <RowMenu items={menu} />
        </div>
      </header>

      <CountChips counts={deck.counts} />

      <section className="dash-section">
        <div className="section-head">
          <h2>Cards</h2>
          <div className="section-extra">
            <span className="muted">{query ? `${count.count.toLocaleString()}${count.more ? '+' : ''}` : deck.total.toLocaleString()}</span>
            <BookmarkFilter query={query} onChange={setQuery} />
            <input type="search" placeholder="Filter front, back or tags" aria-label="Filter cards" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
        <div className="section-body">
          <CardList
            decks={decks}
            deckId={deck.id}
            empty={
              query ? undefined : (
                <span className="empty-cta">
                  No cards yet.
                  <Button size="sm" onClick={() => onAdd(deck.id)}>
                    <PlusIcon /> Add the first card
                  </Button>
                </span>
              )
            }
            query={query}
            version={version}
            onCount={(n, more) => setCount({ count: n, more })}
            onChanged={() => void reload()}
            onTag={setQuery}
            notify={notify}
          />
        </div>
      </section>

      {dialog === 'options' && (
        <DeckOptionsModal
          deck={deck}
          decks={decks}
          notify={notify}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null)
            await reload()
          }}
          onDelete={() => {
            setDialog(null)
            onDeleteDeck(deck)
          }}
        />
      )}
      {dialog === 'look' && (
        <DeckLookModal
          deck={deck}
          notify={notify}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null)
            await reload()
          }}
        />
      )}
    </div>
  )
}
