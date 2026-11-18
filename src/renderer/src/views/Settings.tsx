import { useEffect, useRef, useState } from 'react'
import { DEFAULT_APPEARANCE, SIDEBAR_PRESETS, type Appearance } from '../appearance'
import { ThemeGallery } from '../components/ThemeGallery'
import { AssistantSettings } from '../components/AssistantSettings'
import { CardTypeSettings } from '../components/CardTypeSettings'
import { DialogSettings } from '../components/DialogSettings'
import { McpSettings } from '../components/McpSettings'
import { SchedulerSettings } from '../components/SchedulerSettings'
import { UpdateSettings } from '../components/UpdateSettings'
import { SettingsSelect, SettingRow as Row, SettingsSection } from '../components/SettingsFields'
import { Button } from '../components/shadcn/button'
import fieldStyles from '../css/SettingsFields.module.css'
import { backup, exportCsv } from '../data'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { isMac } from '../platform'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogDescription } from '../components/shadcn/dialog'
import { Bot, CalendarClock, Database, Palette, Plug, X } from 'lucide-react'
import styles from '../css/Settings.module.css'

export type AppSettingsSection = 'appearance' | 'study' | 'assistant' | 'integrations' | 'data'

const SECTIONS = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'study', label: 'Study defaults', icon: CalendarClock },
  { id: 'assistant', label: 'Study assistant', icon: Bot },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'data', label: 'Data & storage', icon: Database }
] as const

const SECTION_DESCRIPTIONS: Record<AppSettingsSection, string> = {
  appearance: 'Theme and interface preferences for all spaces.',
  study: 'Shared study preferences. Configure daily limits and retention in each deck’s settings.',
  assistant: 'Connect Claude Code for use across all spaces.',
  integrations: 'Connect external AI assistants to your collection.',
  data: 'Storage and backups for your entire collection, across all spaces.'
}

export function Settings({
  appearance,
  onChange,
  onClose,
  initialSection = 'appearance',
  notify
}: {
  appearance: Appearance
  onClose: () => void
  onChange: (change: Partial<Appearance>) => void
  initialSection?: AppSettingsSection
  notify: Notify
}) {
  const [section, setSection] = useState<AppSettingsSection>(initialSection)
  const opener = useRef(document.activeElement as HTMLElement | null)
  const run = useRun(notify)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className={styles.dialog} aria-modal="true"
        onKeyDown={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          // This dialog is opened from application actions rather than a DialogTrigger.
          event.preventDefault()
          opener.current?.focus()
        }}>
        <header className={styles.header}>
          <div className={styles.headerText}>
            <DialogTitle className={styles.title}>App settings</DialogTitle>
            <DialogDescription className={styles.scope}>Applies to all spaces</DialogDescription>
          </div>
          <div className={styles.actions}>
            {section === 'appearance' && <Button variant="outline" size="sm" onClick={() => onChange(DEFAULT_APPEARANCE)}>Reset appearance</Button>}
            <DialogClose asChild><Button variant="ghost" size="icon-sm" aria-label="Close settings"><X size={18} /></Button></DialogClose>
          </div>
        </header>
        <div className={styles.layout}>
          <nav className={styles.sidebar} aria-label="Settings sections">
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <Button variant="ghost"
                key={id}
                className={section === id ? styles.activeSection : styles.section}
                aria-current={section === id ? 'page' : undefined}
                onClick={() => setSection(id)}
              >
                <Icon size={18} aria-hidden="true" />
                {label}
              </Button>
            ))}
            <p className={styles.savedNote}>Changes save automatically</p>
          </nav>
          <div className={styles.content} key={section}>
            <div className={styles.pageHeading}>
              <h2>{SECTIONS.find(({ id }) => id === section)?.label}</h2>
              <p>{SECTION_DESCRIPTIONS[section]}</p>
            </div>
            {section === 'appearance' && <>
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
                <Row label="Sidebar width" description="Choose a preset, or drag the sidebar’s edge.">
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
              </SettingsSection>

            </>}

            {section === 'study' && <>
              <SchedulerSettings notify={notify} />
              <CardTypeSettings />
              {isMac && <DialogSettings notify={notify} />}
            </>}

            {section === 'assistant' && <AssistantSettings notify={notify} />}

            {section === 'integrations' && <McpSettings notify={notify} />}

            {section === 'data' && <>
              <NotesSettings notify={notify} />
              <UpdateSettings />
              <SettingsSection title="Collection backups & export">
                <p className={fieldStyles.description}>
                  Export and backup include every space. To export a single deck, use its ⋯ menu.
                </p>
                <Row label="Export cards" description="Save all cards and their card types as CSV, without scheduling or review history.">
                  <Button variant="outline" size="sm" onClick={() => run(() => exportCsv(null, notify))}>Export all cards (CSV)</Button>
                </Row>
                <Row label="Database backup" description="Keep cards, scheduling, and review history. Back up the media folder separately.">
                  <Button variant="outline" size="sm" onClick={() => run(() => backup(notify))}>Back up database</Button>
                </Row>
              </SettingsSection>
            </>}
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
    <SettingsSection title="Notes storage">
      <p className={fieldStyles.description}>
        This is the root notes folder for all spaces. Each space uses its own subfolder. Changing this location affects the entire app.
      </p>
      <Row label="Folder" description="Files added or changed here appear when you return to BrainSpace.">
        <code className={fieldStyles.value}>{folder ?? 'Loading…'}</code>
      </Row>
      <div className={fieldStyles.actions}>
        <Button variant="outline" size="sm" onClick={() => run(() => window.api.revealNote(''))}>Show in folder</Button>
        <Button variant="outline" size="sm"
          onClick={() =>
            run(async () => {
              const chosen = await window.api.chooseNotesFolder()
              if (chosen) setFolder(chosen)
            })
          }
        >
          Choose another folder…
        </Button>
      </div>
    </SettingsSection>
  )
}
