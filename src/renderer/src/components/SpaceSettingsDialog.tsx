import { Folder, GraduationCap, Network, Palette, RotateCcw, SquareDashedMousePointer, Trash2, Users, X } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { withLook, type Space, type SpaceDefaults } from '../../../shared/spaces'
import styles from '../css/Settings.module.css'
import fieldStyles from '../css/SettingsFields.module.css'
import { isMobile } from '../platform'
import { useSharedSpaces } from '../sharedSpaces'
import type { Notify } from '../util'
import { HelpLink } from './HelpLink'
import { SettingRow as Row, SettingsSection, SettingsSwitch } from './SettingsFields'
import { SpaceLookFields } from './SpaceLookFields'
import { SpaceIconPicker } from './SpaceIconPicker'
import { Button } from './shadcn/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './shadcn/dialog'
import { Spinner } from './shadcn/spinner'

const SpaceSharingSettings = lazy(() => import('./ShareSpaceDialog').then((m) => ({ default: m.SpaceSharingSettings })))

const SECTIONS = [
  { id: 'look', label: 'Look', icon: Palette, description: 'The icon of this space, and the background of it and every page in it.' },
  { id: 'study', label: 'Studying', icon: GraduationCap, description: 'All decks of the space together.' },
  { id: 'sharing', label: 'Sharing', icon: Users, description: 'Who works in this space with you.' },
  { id: 'space', label: 'Space', icon: SquareDashedMousePointer, description: 'Where the space shows, and what becomes of it.' }
] as const
const SHOWN_SECTIONS = SECTIONS.filter(({ id }) => id !== 'sharing' || !isMobile)
type SectionId = (typeof SECTIONS)[number]['id']

/** The settings of one space, in an overlay like the app's settings. */
export function SpaceSettingsDialog({
  open,
  path,
  name,
  space,
  defaults,
  cards,
  due,
  favorite,
  notify,
  onChange,
  onFavorite,
  onStudy,
  onGraph,
  onForget,
  onUnspace,
  onDelete,
  onSyncSettings,
  onShowSharedDeck,
  onClose
}: {
  open: boolean
  path: string
  name: string
  space: Space
  defaults: SpaceDefaults
  /** Cards in the space's decks, and how many are due. */
  cards: number
  due: number
  favorite: boolean
  notify: Notify
  onChange: (space: Space) => void
  onFavorite: (favorite: boolean) => void
  onStudy: () => void
  onGraph: () => void
  onForget: () => void
  onUnspace: () => void
  onDelete: () => void
  onSyncSettings: () => void
  onShowSharedDeck: (space: string, deck: string) => void
  onClose: () => void
}) {
  const { share } = useSharedSpaces()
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
              {SHOWN_SECTIONS.map(({ id, label, icon: Icon }) => (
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
              <h2>
                {current.label}
                {section === 'sharing' && <HelpLink to="shared-spaces" label="Help about shared spaces" />}
              </h2>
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
                <Row wide label="Color, pattern or a plug-in’s background" description="New spaces start with what is set in Settings › Spaces.">
                  <SpaceLookFields look={space} onChange={(look) => onChange(withLook(space, look))} />
                </Row>
                <div className={fieldStyles.actions}>
                  <Button variant="outline" size="sm" onClick={() => onChange(withLook(space, defaults))}>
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
            {section === 'sharing' && (
              <Suspense fallback={<Spinner />}>
                <SpaceSharingSettings
                  path={path}
                  notify={notify}
                  onSettings={leave(onSyncSettings)}
                  onShowSpace={(shared) => leave(() => share(shared))()}
                  onShowDeck={(deck) => leave(() => onShowSharedDeck(path, deck))()}
                  onClose={close}
                />
              </Suspense>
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
