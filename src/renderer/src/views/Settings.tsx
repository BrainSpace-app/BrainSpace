import { useEffect, useState } from 'react'
import { ACCENTS, BACKGROUNDS, DEFAULT_APPEARANCE, SIDEBAR_PRESETS, type Appearance } from '../appearance'
import { AiProviderSettings } from '../components/AiProviderSettings'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/shadcn/tabs'
import { useAiSettings } from '../settings'
import styles from '../css/AiProviderSettings.module.css'
import { CardTypeSettings } from '../components/CardTypeSettings'
import { DialogSettings } from '../components/DialogSettings'
import { McpSettings } from '../components/McpSettings'
import { SchedulerSettings } from '../components/SchedulerSettings'
import { UpdateSettings } from '../components/UpdateSettings'
import { Segmented, SettingRow as Row, Swatches } from '../components/ui'
import { backup, exportCsv, importApkg } from '../data'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { isMac } from '../platform'

export function Settings({
  initialTab = 'general',
  appearance,
  onChange,
  onImportDeckFile,
  reload,
  notify
}: {
  initialTab?: 'general' | 'ai'
  appearance: Appearance
  onChange: (change: Partial<Appearance>) => void
  /** Asks for a deck file (.bsdeck) to import. */
  onImportDeckFile: () => void
  reload: () => Promise<void>
  notify: Notify
}) {
  const ai = useAiSettings()
  const [tab, setTab] = useState<string>(initialTab)
  const [importing, setImporting] = useState(false)

  const run = useRun(notify)

  return (
    <div className={tab === 'ai' ? 'page wide' : 'page'}>
      <header className="page-header">
        <h1>Settings</h1>
        {tab === 'general' && <button onClick={() => onChange(DEFAULT_APPEARANCE)}>Reset appearance</button>}
      </header>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Settings">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="ai">AI providers</TabsTrigger>
        </TabsList>
        <TabsContent value="ai" className={styles.sections}>
          <AiProviderSettings notify={notify} />
          {ai.enabled && isMac && <DialogSettings notify={notify} />}
          {ai.enabled && <McpSettings notify={notify} />}
        </TabsContent>
        <TabsContent value="general" className={styles.sections}>
          <section className="panel settings">
            <h2>Colors</h2>
            <Row label="Theme">
              <Segmented
                value={appearance.theme}
                options={[
                  ['system', 'System'],
                  ['light', 'Light'],
                  ['dark', 'Dark']
                ]}
                onChange={(theme) => onChange({ theme })}
              />
            </Row>
            <Row label="Background">
              <Swatches value={appearance.background} colors={BACKGROUNDS} onChange={(background) => onChange({ background })} />
            </Row>
            <Row label="Accent color">
              <Swatches value={appearance.accent} colors={ACCENTS} onChange={(accent) => onChange({ accent })} />
            </Row>
            <p className="muted small">
              Each deck can also have its own icon and background image: open the deck and click its icon.
            </p>
          </section>

          <section className="panel settings">
            <h2>Layout</h2>
            <Row label="Sidebar">
              <Segmented
                value={appearance.sidebarSide}
                options={[
                  ['left', 'Left'],
                  ['right', 'Right']
                ]}
                onChange={(sidebarSide) => onChange({ sidebarSide })}
              />
              <Segmented
                value={(Object.entries(SIDEBAR_PRESETS).find(([, px]) => px === appearance.sidebarWidth)?.[0] ?? '') as keyof typeof SIDEBAR_PRESETS}
                options={[
                  ['narrow', 'Narrow'],
                  ['normal', 'Normal'],
                  ['wide', 'Wide']
                ]}
                onChange={(size) => onChange({ sidebarWidth: SIDEBAR_PRESETS[size] })}
              />
              <span className="muted small">or drag its edge</span>
            </Row>
            <Row label="Content width">
              <Segmented
                value={appearance.width}
                options={[
                  ['centered', 'Centered'],
                  ['full', 'Full width']
                ]}
                onChange={(width) => onChange({ width })}
              />
            </Row>
            <Row label="Subdecks">
              <Segmented
                value={appearance.subdecks}
                options={[
                  ['grid', 'Tiles'],
                  ['list', 'List']
                ]}
                onChange={(subdecks) => onChange({ subdecks })}
              />
            </Row>
            <Row label="Density">
              <Segmented
                value={appearance.density}
                options={[
                  ['comfortable', 'Comfortable'],
                  ['compact', 'Compact']
                ]}
                onChange={(density) => onChange({ density })}
              />
            </Row>
          </section>

          <SchedulerSettings notify={notify} />

          <CardTypeSettings />

          <NotesSettings notify={notify} />

          <UpdateSettings />

          <section className="panel">
            <h2>Your data</h2>
            <p className="muted">
              Everything is stored in one local file. A deck file (.bsdeck) holds a deck with its subdecks, cards, images
              and options: to share a deck, use Share deck in its ⋯ menu. Import also accepts CSV, TSV and Anki text exports
              (columns: front, back, tags, deck). Subdecks are written as in Anki: Parent::Child. To import into a specific
              deck, use Import CSV in that deck's ⋯ menu.
            </p>
            <div className="row-actions left">
              <button onClick={onImportDeckFile}>Import deck file (.bsdeck)</button>
              <button
                disabled={importing}
                onClick={() => {
                  setImporting(true)
                  void run(() => importApkg(notify, reload)).finally(() => setImporting(false))
                }}
              >
                {importing ? 'Importing…' : 'Import Anki package (.apkg)'}
              </button>
              <button onClick={() => run(() => exportCsv(null, notify))}>Export all cards (CSV)</button>
              <button onClick={() => run(() => backup(notify))}>Back up database</button>
            </div>
            <p className="muted small">
              The Anki import keeps note fields, images and the deck hierarchy, and turns cloze notes into cards with a cloze
              type; templates are not imported. CSV export contains the cards and their card types; a database backup also
              keeps scheduling and review history.
            </p>
          </section>
        </TabsContent>
      </Tabs>
    </div>
  )
}

function NotesSettings({ notify }: { notify: Notify }) {
  const [folder, setFolder] = useState<string | null>(null)
  const run = useRun(notify)
  useEffect(() => {
    window.api.notesFolder().then(setFolder, () => {})
  }, [])
  return (
    <section className="panel">
      <h2>Notes</h2>
      <p className="muted">
        Notes are Markdown (.md) files in a folder on this computer, with its subfolders as the folders in the
        sidebar. Files you add or change there show up when you come back to BrainSpace.
      </p>
      {folder && <p className="small"><code>{folder}</code></p>}
      <div className="row-actions left">
        <button onClick={() => run(() => window.api.revealNote(''))}>Show in folder</button>
        <button
          onClick={() =>
            run(async () => {
              const chosen = await window.api.chooseNotesFolder()
              if (chosen) setFolder(chosen)
            })
          }
        >
          Choose another folder…
        </button>
      </div>
    </section>
  )
}
