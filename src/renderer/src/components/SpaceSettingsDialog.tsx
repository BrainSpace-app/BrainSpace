import { Folder, GraduationCap, Network, Palette, RotateCcw, SquareDashedMousePointer, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import type { Space, SpaceDefaults } from '../../../shared/spaces'
import styles from '../css/Settings.module.css'
import fieldStyles from '../css/SettingsFields.module.css'
import { SettingRow as Row, SettingsSection, SettingsSwitch } from './SettingsFields'
import { SpaceLookFields } from './SpaceView'
import { SpaceIconPicker } from './SpaceIconPicker'
import { Button } from './shadcn/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './shadcn/dialog'

const SECTIONS = [
  { id: 'look', label: 'Look', icon: Palette, description: 'The icon of this space, and the background of it and every page in it.' },
  { id: 'study', label: 'Studying', icon: GraduationCap, description: 'All decks of the space together.' },
  { id: 'space', label: 'Space', icon: SquareDashedMousePointer, description: 'Where the space shows, and what becomes of it.' }
] as const
type SectionId = (typeof SECTIONS)[number]['id']

/** The settings of one space, in an overlay like the app's settings. */
export function SpaceSettingsDialog({
  open,
  name,
  space,
  defaults,
  cards,
  due,
  favorite,
  onChange,
  onFavorite,
  onStudy,
  onGraph,
  onForget,
  onUnspace,
  onDelete,
  onClose
}: {
  open: boolean
  name: string
  space: Space
  defaults: SpaceDefaults
  /** Cards in the space's decks, and how many are due. */
  cards: number
  due: number
  favorite: boolean
  onChange: (space: Space) => void
  onFavorite: (favorite: boolean) => void
  onStudy: () => void
  onGraph: () => void
  onForget: () => void
  onUnspace: () => void
  onDelete: () => void
  onClose: () => void
}) {
  const [section, setSection] = useState<SectionId>('look')
  const current = SECTIONS.find((s) => s.id === section)!
  const close = (): void => {
    setSection('look')
    onClose()
  }
  const leave = (then: () => void) => (): void => {
    close()
    then()
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className={styles.dialog} aria-modal="true">
        <header className={styles.header}>
          <div className={styles.headerText}>
            <DialogTitle className={styles.title}>Space settings</DialogTitle>
            <DialogDescription className={styles.scope}>For “{name}”</DialogDescription>
          </div>
          <div className={styles.actions}>
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close space settings">
                <X size={18} />
              </Button>
            </DialogClose>
          </div>
        </header>
        <div className={styles.layout}>
          <div className={styles.sidebar}>
            <div className={styles.sectionList} role="tablist" aria-label="Space settings sections" aria-orientation="vertical">
              {SECTIONS.map(({ id, label, icon: Icon }) => (
                <Button
                  key={id}
                  variant="ghost"
                  role="tab"
                  aria-selected={section === id}
                  className={section === id ? styles.activeSection : styles.section}
                  onClick={() => setSection(id)}
                >
                  <Icon size={18} aria-hidden="true" />
                  {label}
                </Button>
              ))}
            </div>
            <p className={styles.savedNote}>Changes save automatically</p>
          </div>
          <div className={styles.content} key={section} role="tabpanel">
            <div className={styles.pageHeading}>
              <h2>{current.label}</h2>
              <p>{current.description}</p>
            </div>
            {section === 'look' && (
              <SettingsSection title="Icon">
                <div className={fieldStyles.block}>
                  <SpaceIconPicker
                    value={space.icon}
                    onChange={(icon) => {
                      const { icon: _old, ...rest } = space
                      onChange(icon ? { ...rest, icon } : rest)
                    }}
                  />
                </div>
              </SettingsSection>
            )}
            {section === 'look' && (
              <SettingsSection title="Background">
                <Row label="Color and pattern" description="New spaces start with what is set in Settings › Spaces.">
                  <div className={styles.spaceLook}>
                    <SpaceLookFields
                      color={space.color}
                      pattern={space.pattern}
                      onColor={(color) => onChange({ ...space, color })}
                      onPattern={(pattern) => onChange({ ...space, pattern })}
                    />
                  </div>
                </Row>
                <div className={fieldStyles.actions}>
                  <Button variant="outline" size="sm" onClick={() => onChange({ ...space, color: defaults.color, pattern: defaults.pattern })}>
                    Use the defaults
                  </Button>
                </div>
              </SettingsSection>
            )}
            {section === 'study' && (
              <SettingsSection title="The decks of the space">
                <Row label="Study" description={due ? `${due} cards are due in the space’s decks.` : 'Nothing is due right now.'}>
                  <Button size="sm" disabled={!due} onClick={leave(onStudy)}>
                    <GraduationCap /> Study
                  </Button>
                </Row>
                <Row label="Card graph" description="Which cards of the space are alike, grouped into topics.">
                  <Button variant="outline" size="sm" disabled={cards < 2} onClick={leave(onGraph)}>
                    <Network /> Open the graph
                  </Button>
                </Row>
                <Row label="Forget & relearn" description={`Makes all ${cards} cards new again, as if never studied; it can be undone right after.`}>
                  <Button variant="outline" size="sm" disabled={!cards} onClick={leave(onForget)}>
                    <RotateCcw /> Forget & relearn…
                  </Button>
                </Row>
              </SettingsSection>
            )}
            {section === 'space' && (
              <>
                <SettingsSection title="In the sidebar">
                  <Row label="Starred" description="At the top of the sidebar, on Home and in the Spaces menu.">
                    <SettingsSwitch checked={favorite} onCheckedChange={onFavorite} />
                  </Row>
                </SettingsSection>
                <SettingsSection title="Change or remove">
                  <Row label="Back to a folder" description="Its decks, notes and files stay in the folder; its groups, widgets and look are dropped.">
                    <Button variant="outline" size="sm" onClick={leave(onUnspace)}>
                      <Folder /> Turn into a folder
                    </Button>
                  </Row>
                  <Row label="Delete" description="Its notes, files and folders go to the Trash; its decks stay, at the top of the sidebar.">
                    <Button variant="destructive" size="sm" onClick={leave(onDelete)}>
                      <Trash2 /> Delete space…
                    </Button>
                  </Row>
                </SettingsSection>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
