import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { CalendarDays, CalendarClock, Database, Palette, Plug, Puzzle, RefreshCw, SquareDashedMousePointer, X } from 'lucide-react'
import type { DeckInfo, VersionInfo } from '../../../shared/api'
import { DEFAULT_APPEARANCE, SIDEBAR_PRESETS, type Appearance } from '../appearance'
import { CardTypeSettings } from '../components/CardTypeSettings'
import { DeckSelect } from '../components/DeckSelect'
import { isMac } from '../platform'
import { AppleCalendarSettings } from '../components/AppleCalendarSettings'
import { McpSettings } from '../components/McpSettings'
import { ReminderSettings } from '../components/ReminderSettings'
import { SchedulerSettings } from '../components/SchedulerSettings'
import { SyncSettings } from '../components/SyncSettings'
import { SettingRow as Row, SettingsSection, SettingsSelect, SettingsSwitch } from '../components/SettingsFields'
import { SpaceLookFields } from '../components/SpaceView'
import { DEFAULT_SPACE_DEFAULTS, type SpaceDefaults } from '../../../shared/spaces'
import { DEFAULT_UNDO_SHORTCUT } from '../../../shared/shortcuts'
import { ShortcutInput } from '../components/ShortcutInput'
import { ThemeGallery } from '../components/ThemeGallery'
import { UpdateSettings } from '../components/UpdateSettings'
import { Button } from '../components/shadcn/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '../components/shadcn/dialog'
import styles from '../css/Settings.module.css'
import fieldStyles from '../css/SettingsFields.module.css'
import { backup, exportCsv, exportPluginFormat, importApkg, importPluginFormat } from '../data'
import { useRun } from '../hooks'
import { notesFolderChanged } from '../noteContents'
import { usePluginFormats } from '../plugins/info'
import { PluginSettingsSections } from '../plugins/slots'
import { isMobile } from '../platform'
import type { Notify } from '../util'
import { Plugins } from './Plugins'

export type SettingsSectionId = 'appearance' | 'study' | 'spaces' | 'calendar' | 'sync' | 'integrations' | 'plugins' | 'data'

const SECTIONS = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'study', label: 'Study defaults', icon: CalendarClock },
  { id: 'spaces', label: 'Spaces', icon: SquareDashedMousePointer },
  ...(isMac ? [{ id: 'calendar', label: 'Calendar', icon: CalendarDays } as const] : []),
  { id: 'sync', label: 'Sync', icon: RefreshCw },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'plugins', label: 'Plug-ins', icon: Puzzle },
  { id: 'data', label: 'Data & storage', icon: Database }
] as const

// MCP and plug-ins need the desktop app
const SHOWN_SECTIONS = isMobile ? SECTIONS.filter(({ id }) => id !== 'integrations' && id !== 'plugins') : SECTIONS

const SECTION_DESCRIPTIONS: Record<SettingsSectionId, string> = {
  appearance: 'Theme and interface preferences.',
  study: 'Shared study preferences. Configure daily limits and retention in each deck’s settings.',
  spaces: 'What every folder’s space starts with, how things move in a space, and how to take a change back.',
  calendar: 'Manage Apple Calendar on this Mac.',
  sync: 'Keep your collection the same on all your devices, and share decks through a sync server.',
  integrations: 'Connect external AI assistants to your collection.',
  plugins: 'Plug-ins add features to BrainSpace. Each one is checked every time it loads, and one that crashes or breaks the app is turned off.',
  data: 'Storage, imports, exports, and backups for your collection.'
}

export function Settings({
  decks,
  appearance,
  onChange,
  onImportDeckFile,
  onClose,
  sidebarDrawer = false,
  initialSection = 'appearance',
  spaceDefaults = DEFAULT_SPACE_DEFAULTS,
  onSpaceDefaults = () => {},
  undoShortcut = DEFAULT_UNDO_SHORTCUT,
  onUndoShortcut = () => {},
  reload,
  notify
}: {
  decks: DeckInfo[]
  appearance: Appearance
  onChange: (change: Partial<Appearance>) => void
  /** Asks for a deck file (.bsdeck) to import. */
  onImportDeckFile: () => void
  spaceDefaults?: SpaceDefaults
  onSpaceDefaults?: (defaults: SpaceDefaults) => void
  /** What undoes the last change outside text fields. */
  undoShortcut?: string
  onUndoShortcut?: (accelerator: string) => void
  onClose: () => void
  /** The sidebar slides over the page (a phone), so its width does not matter. */
  sidebarDrawer?: boolean
  initialSection?: SettingsSectionId
  reload: () => Promise<void>
  notify: Notify
}) {
  const [section, setSection] = useState<SettingsSectionId>(initialSection)
  // from the first progress on, not while the file is being chosen
  const [importing, setImporting] = useState(false)
  useEffect(() => window.api.onImportProgress((p) => setImporting(p.phase !== 'done')), [])
  const [appInfo, setAppInfo] = useState<VersionInfo | null>(null)
  const formats = usePluginFormats()
  const [importDeck, setImportDeck] = useState<number | null>(null)
  const intoDeck = importDeck ?? decks[0]?.id ?? null
  const opener = useRef(document.activeElement as HTMLElement | null)
  const tabRefs = useRef<Record<SettingsSectionId, HTMLButtonElement | null>>({
    appearance: null,
    study: null,
    spaces: null,
    calendar: null,
    sync: null,
    integrations: null,
    plugins: null,
    data: null
  })
  const idPrefix = useId()
  const tabId = (id: SettingsSectionId): string => `${idPrefix}-tab-${id}`
  const panelId = (id: SettingsSectionId): string => `${idPrefix}-panel-${id}`
  const run = useRun(notify)

  useEffect(() => {
    window.api
      .appInfo()
      .then(setAppInfo)
      .catch(() => {})
  }, [])

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number | null = null
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % SHOWN_SECTIONS.length
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + SHOWN_SECTIONS.length) % SHOWN_SECTIONS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = SHOWN_SECTIONS.length - 1
    if (next === null) return
    event.preventDefault()
    const nextId = SHOWN_SECTIONS[next].id
    setSection(nextId)
    tabRefs.current[nextId]?.focus()
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        className={styles.dialog}
        aria-modal="true"
        onKeyDown={(event) => event.stopPropagation()}
        onInteractOutside={(event) => {
          if (document.querySelector('.backdrop')) event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          if (document.querySelector('.backdrop, [data-recording-shortcut]')) event.preventDefault()
        }}
        onCloseAutoFocus={(event) => {
          // This dialog is opened from application actions rather than a DialogTrigger.
          event.preventDefault()
          opener.current?.focus()
        }}
      >
        <header className={styles.header}>
          <div className={styles.headerText}>
            <DialogTitle className={styles.title}>Settings</DialogTitle>
            <DialogDescription className={styles.scope}>Preferences for BrainSpace</DialogDescription>
          </div>
          <div className={styles.actions}>
            {section === 'appearance' && (
              <Button variant="outline" size="sm" onClick={() => onChange(DEFAULT_APPEARANCE)}>
                Reset appearance
              </Button>
            )}
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close settings">
                <X size={18} />
              </Button>
            </DialogClose>
          </div>
        </header>
        <div className={styles.layout}>
          <div className={styles.sidebar}>
            <div className={styles.sectionList} role="tablist" aria-label="Settings sections" aria-orientation="vertical">
              {SHOWN_SECTIONS.map(({ id, label, icon: Icon }, index) => (
                <Button
                  ref={(element) => { tabRefs.current[id] = element }}
                  variant="ghost"
                  key={id}
                  id={tabId(id)}
                  role="tab"
                  aria-selected={section === id}
                  aria-controls={panelId(id)}
                  tabIndex={section === id ? 0 : -1}
                  className={section === id ? styles.activeSection : styles.section}
                  onClick={() => setSection(id)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                >
                  <Icon size={18} aria-hidden="true" />
                  {label}
                </Button>
              ))}
            </div>
            <p className={styles.savedNote}>Changes save automatically</p>
            {appInfo?.version && (
              <p className={styles.version}>
                BrainSpace {appInfo.version}
                {appInfo.commit && ` (${appInfo.commit})`}
              </p>
            )}
          </div>
          <div className={styles.content} key={section} role="tabpanel" id={panelId(section)} aria-labelledby={tabId(section)}>
            <div className={styles.pageHeading}>
              <h2>{SECTIONS.find(({ id }) => id === section)?.label}</h2>
              <p>{SECTION_DESCRIPTIONS[section]}</p>
            </div>
            {section === 'appearance' && (
              <>
                <ThemeGallery appearance={appearance} onChange={onChange} />

                <SettingsSection title="Layout">
                  <Row label="Sidebar position">
                    <SettingsSelect
                      value={appearance.sidebarSide}
                      options={[
                        ['left', 'Left'],
                        ['right', 'Right']
                      ]}
                      onChange={(sidebarSide) => onChange({ sidebarSide })}
                    />
                  </Row>
                  {!sidebarDrawer && (
                    <Row label="Sidebar width" description={isMobile ? 'Choose a preset.' : 'Choose a preset, or drag the sidebar’s edge.'}>
                      <SettingsSelect
                        placeholder={`Custom (${appearance.sidebarWidth}px)`}
                        value={(Object.entries(SIDEBAR_PRESETS).find(([, px]) => px === appearance.sidebarWidth)?.[0] ?? '') as keyof typeof SIDEBAR_PRESETS}
                        options={[
                          ['narrow', 'Narrow'],
                          ['normal', 'Normal'],
                          ['wide', 'Wide']
                        ]}
                        onChange={(size) => onChange({ sidebarWidth: SIDEBAR_PRESETS[size] })}
                      />
                    </Row>
                  )}
                  <Row label="Content width" description="Keep content centered or use all available space.">
                    <SettingsSelect
                      value={appearance.width}
                      options={[
                        ['centered', 'Centered'],
                        ['full', 'Full width']
                      ]}
                      onChange={(width) => onChange({ width })}
                    />
                  </Row>
                  <Row label="Subdecks" description="Display nested decks as tiles or a list.">
                    <SettingsSelect
                      value={appearance.subdecks}
                      options={[
                        ['grid', 'Tiles'],
                        ['list', 'List']
                      ]}
                      onChange={(subdecks) => onChange({ subdecks })}
                    />
                  </Row>
                  <Row label="Density" description="Adjust the spacing between items.">
                    <SettingsSelect
                      value={appearance.density}
                      options={[
                        ['comfortable', 'Comfortable'],
                        ['compact', 'Compact']
                      ]}
                      onChange={(density) => onChange({ density })}
                    />
                  </Row>
                  <Row label="Animations" description="Turn off animations and transitions, or follow the system’s Reduce motion.">
                    <SettingsSelect
                      value={appearance.motion}
                      options={[
                        ['system', 'Like the system'],
                        ['reduce', 'Off']
                      ]}
                      onChange={(motion) => onChange({ motion })}
                    />
                  </Row>
                </SettingsSection>
              </>
            )}

            {section === 'spaces' && (
              <SettingsSection title="Every space">
                <Row label="Background" description="A new space starts with this color and pattern; each space can change its own.">
                  <div className={styles.spaceLook}>
                    <SpaceLookFields
                      color={spaceDefaults.color}
                      pattern={spaceDefaults.pattern}
                      onColor={(color) => onSpaceDefaults({ ...spaceDefaults, color })}
                      onPattern={(pattern) => onSpaceDefaults({ ...spaceDefaults, pattern })}
                    />
                  </div>
                </Row>
                <Row label="Playful" description="New modules pop in, and a space cheers when nothing is due or a to-do list is done.">
                  <SettingsSwitch checked={spaceDefaults.playful} onCheckedChange={(playful) => onSpaceDefaults({ ...spaceDefaults, playful })} />
                </Row>
              </SettingsSection>
            )}
            {section === 'spaces' && (
              <SettingsSection title="Undo">
                <Row
                  label="Shortcut"
                  description="Takes back the last change: in a space, a deleted or forgotten deck, an assistant’s change. In a text field it undoes the typing."
                >
                  <ShortcutInput label="Undo" value={undoShortcut} fallback={DEFAULT_UNDO_SHORTCUT} onChange={onUndoShortcut} />
                </Row>
              </SettingsSection>
            )}
            {section === 'spaces' && <NotesSettings notify={notify} />}
            {section === 'study' && (
              <>
                <SchedulerSettings notify={notify} />
                {!isMobile && <ReminderSettings notify={notify} />}
                <CardTypeSettings />
              </>
            )}

            {isMac && section === 'calendar' && <AppleCalendarSettings />}

            {section === 'sync' && <SyncSettings notify={notify} />}

            {section === 'integrations' && <McpSettings notify={notify} />}

            {section === 'plugins' && (
              <>
                <Plugins notify={notify} />
                <PluginSettingsSections />
              </>
            )}

            {section === 'data' && (
              <>
                {/* the notes folder and the update check need the desktop app */}
                {!isMobile && <NotesSettings notify={notify} />}
                {!isMobile && <UpdateSettings />}
                <SettingsSection title="Your data">
                  <p className={fieldStyles.description}>
                    {isMobile
                      ? 'Everything is stored on this device. A deck file (.bsdeck) holds a deck with its subdecks, cards, images and options: to share a deck, use Share on its page.'
                      : "Everything is stored in one local file. A deck file (.bsdeck) holds a deck with its subdecks, cards, images and options: to save one, use Export deck in the deck's ⋯ menu."}
                  </p>
                  <Row label="Deck file" description="Import a shared .bsdeck file with its cards, images, and options.">
                    <Button variant="outline" size="sm" onClick={onImportDeckFile}>
                      Import deck file (.bsdeck)
                    </Button>
                  </Row>
                  <Row label="Anki package" description="Keeps note fields, images, deck hierarchy, and cloze notes; templates are not imported.">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={importing}
                      onClick={() => void run(() => importApkg(notify, reload))}
                    >
                      {importing ? 'Importing…' : 'Import Anki package (.apkg, .colpkg)'}
                    </Button>
                  </Row>
                  {/* CSV files and backups need the desktop's file dialogs */}
                  {!isMobile && (
                    <>
                    <Row label="Export cards" description="Save all cards and their card types as CSV, without scheduling or review history.">
                      <Button variant="outline" size="sm" onClick={() => run(() => exportCsv(null, notify))}>
                        Export all cards (CSV)
                      </Button>
                    </Row>
                    <Row label="Database backup" description="Keep cards, scheduling, and review history. Back up the media folder separately.">
                      <Button variant="outline" size="sm" onClick={() => run(() => backup(notify))}>
                        Back up database
                      </Button>
                    </Row>
                    </>
                  )}
                  {(formats.imports.length > 0 || formats.exports.length > 0) && (
                    <div className={fieldStyles.actions}>
                      {formats.imports.length > 0 && intoDeck !== null && (
                        <>
                          <span className={fieldStyles.description}>Import into</span>
                          <DeckSelect decks={decks} value={intoDeck} onChange={(id) => setImportDeck(id)} />
                          {formats.imports.map(({ pluginId, format }) => (
                            <Button
                              variant="outline"
                              size="sm"
                              key={`${pluginId}/${format.id}`}
                              onClick={() => run(() => importPluginFormat(pluginId, format, intoDeck, notify, reload))}
                            >
                              Import {format.label}…
                            </Button>
                          ))}
                        </>
                      )}
                      {formats.exports.map(({ pluginId, format }) => (
                        <Button
                          variant="outline"
                          size="sm"
                          key={`${pluginId}/${format.id}`}
                          onClick={() => run(() => exportPluginFormat(pluginId, format, null, notify))}
                        >
                          Export all cards as {format.label}…
                        </Button>
                      ))}
                    </div>
                  )}
                </SettingsSection>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function NotesSettings({ notify }: { notify: Notify }) {
  const [folder, setFolder] = useState<string | null>(null)
  const run = useRun(notify)
  useEffect(() => {
    window.api.notesFolder().then(setFolder, () => {})
  }, [])
  return (
    <SettingsSection title="Where notes, files and spaces are kept">
      <p className={fieldStyles.description}>
        Notes are Markdown (.md) files in a folder on this computer, with its subfolders as the folders and spaces in the
        sidebar. Slides and other files put into a space are copied into the space’s folder there.
      </p>
      <Row label="Folder" description="Files added or changed here appear when you return to BrainSpace.">
        <code className={fieldStyles.value}>{folder ?? 'Loading…'}</code>
      </Row>
      <div className={fieldStyles.actions}>
        <Button variant="outline" size="sm" onClick={() => run(() => window.api.revealNote(''))}>
          Show in folder
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            run(async () => {
              const chosen = await window.api.chooseNotesFolder()
              if (!chosen) return
              setFolder(chosen)
              notesFolderChanged()
            })
          }
        >
          Choose another folder…
        </Button>
      </div>
    </SettingsSection>
  )
}
