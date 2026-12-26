import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { DeckInfo, FolderOptions } from '../../../shared/api'
import { newCardsWithin } from '../../../shared/folderLimits'
import { contentTree, findFolderNode } from '../../../shared/folders'
import { foldersIn } from '../../../shared/notes'
import { withLook, type Space, type SpaceDefaults } from '../../../shared/spaces'
import { NO_LIMITS } from '../../../shared/studyPace'
import styles from '../css/SpaceOnboarding.module.css'
import { useNoteContents } from '../noteContents'
import { useContributions } from '../plugins/registry'
import { PluginSpaceSetups, type SpaceSetupValues } from '../plugins/spaceSetup'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import { loadSpaceIcons } from '../spaceIcons'
import { designedSpace, namesIn, plannedSpace, spaceNameProblem, startingDesign, stepsFor, type SpacePlace, type SpaceTarget } from '../spaceOnboarding'
import { errorMessage } from '../util'
import { SpaceIconPicker } from './SpaceIconPicker'
import { SpaceLookFields } from './SpaceLookFields'
import { SpacePreview } from './SpacePreview'
import { SpaceStartCards } from './SpaceTemplates'
import { StudyPacePicker } from './StudyPacePicker'
import { Button } from './shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './shadcn/dialog'
import { Input } from './shadcn/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'

const TOP_LEVEL = '/'

const isComposing = (event: KeyboardEvent): boolean => event.nativeEvent.isComposing || event.keyCode === 229

const isChosen = (choice: Element): boolean => choice.getAttribute('aria-checked') === 'true' || choice.getAttribute('aria-pressed') === 'true'

function LocationField({ value, folders, disabled, onChange }: { value: string; folders: readonly string[]; disabled: boolean; onChange: (path: string) => void }) {
  const { spaces } = useSharedSpaces()
  return (
    <div className={styles.field}>
      <span>Location</span>
      <Select value={value || TOP_LEVEL} onValueChange={(path) => onChange(path === TOP_LEVEL ? '' : path)} disabled={disabled}>
        <SelectTrigger aria-label="Location" className={styles.location}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value={TOP_LEVEL}>Top level</SelectItem>
          {folders.map((path) => (
            <SelectItem key={path} value={path}>
              {placePath(spaces, path)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function SpaceOnboarding({
  target,
  decks,
  defaults,
  onCreate,
  onClose
}: {
  target: SpaceTarget
  decks: readonly DeckInfo[]
  defaults: SpaceDefaults
  onCreate: (place: SpacePlace, space: Space, limits: FolderOptions | null, setups: SpaceSetupValues) => Promise<void>
  onClose: () => void
}) {
  const contents = useNoteContents()
  const ids = useId()
  const steps = stepsFor(target, useContributions('spaceSetup').length > 0)
  const [reached, setReached] = useState(0)
  const at = Math.min(reached, steps.length - 1)
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const [name, setName] = useState('')
  const [parent, setParent] = useState(target.kind === 'new' ? target.parent : '')
  const [design, setDesign] = useState(() => startingDesign(defaults))
  const [chosenLimits, setChosenLimits] = useState<FolderOptions | null>(null)
  const [storedLimits, setStoredLimits] = useState<FolderOptions>(NO_LIMITS)
  const [setups, setSetups] = useState<SpaceSetupValues>({})
  const [problem, setProblem] = useState<{ text: string } | null>(null)
  const [creating, setCreating] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const entered = useRef(0)

  const step = steps[at]
  const last = at === steps.length - 1
  const busy = creating || contents === null
  const shownName = target.kind === 'folder' ? target.path.split('/').at(-1)! : name.trim()
  const problemId = `${ids}problem`
  const progressId = `${ids}progress`

  const folders = useMemo(() => {
    const paths = contents ? foldersIn(contents.notes).map((folder) => folder.path) : []
    return parent && !paths.includes(parent) ? [parent, ...paths] : paths
  }, [contents, parent])

  const children = useMemo(() => {
    if (target.kind === 'new' || !contents) return []
    return findFolderNode(contentTree(decks, contents.notes, contents.pdfs, contents.files), target.path)?.children ?? []
  }, [target, contents, decks])

  const existing = target.kind === 'folder' ? target.path : null
  const newCards = useMemo(() => (existing === null ? 0 : newCardsWithin(decks, existing)), [decks, existing])

  const planned = useMemo(() => plannedSpace(design.template, children, defaults), [design.template, children, defaults])
  const space = useMemo(() => designedSpace(planned, design), [planned, design])

  const focusStep = (): void => (input.current ?? heading.current)?.focus()

  useEffect(() => void loadSpaceIcons(), [])

  useEffect(() => {
    if (existing === null) return
    let current = true
    window.api.getFolderOptions(existing).then(
      (options) => current && setStoredLimits(options),
      () => {}
    )
    return () => {
      current = false
    }
  }, [existing])

  useEffect(() => {
    if (entered.current === at) return
    entered.current = at
    focusStep()
  }, [at])

  useEffect(() => {
    if (problem) focusStep()
  }, [problem])

  const show = (index: number): void => {
    setDirection(index < at ? 'back' : 'forward')
    setReached(index)
  }

  const refuse = (reason: string): void => {
    setProblem({ text: reason })
    if (target.kind === 'new') show(0)
  }

  const nameIsFine = (): boolean => {
    if (target.kind === 'folder') return true
    if (!contents) return false
    const reason = spaceNameProblem(name, namesIn(contents, parent))
    if (reason) refuse(reason)
    return reason === null
  }

  const goTo = (index: number): void => {
    if (busy || index < 0 || index >= steps.length) return
    if (index > at && !nameIsFine()) return
    setProblem(null)
    show(index)
  }

  const create = async (): Promise<void> => {
    if (busy || !nameIsFine()) return
    setCreating(true)
    setProblem(null)
    try {
      await onCreate(target.kind === 'folder' ? target : { ...target, parent, name: name.trim() }, space, chosenLimits, setups)
    } catch (reason) {
      refuse(errorMessage(reason))
    } finally {
      setCreating(false)
    }
  }

  const advance = (): void => {
    if (last) void create()
    else goTo(at + 1)
  }

  const onPanelKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || step.id === 'name' || isComposing(event)) return
    const from = event.target as HTMLElement
    if (step.id === 'plugins' && from !== heading.current) return
    if (event.repeat) return event.preventDefault()
    const choice = from.closest('button')
    if (choice && !isChosen(choice)) return
    event.preventDefault()
    if (step.id === 'pace' && from instanceof HTMLInputElement) next.current?.focus()
    else if (from instanceof HTMLInputElement && from.value) panel.current?.querySelector<HTMLElement>('[role="radio"]')?.focus()
    else advance()
  }

  const pickIcon = (icon: string | undefined): void => {
    setDesign({ ...design, icon })
    if (!icon) heading.current?.focus()
  }

  const cancel = (): void => {
    if (!creating) onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className={styles.dialog}
        aria-modal="true"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          focusStep()
        }}
        onEscapeKeyDown={(event) => {
          if (event.isComposing) event.preventDefault()
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <header className={styles.header}>
          <div className={styles.heading}>
            <DialogTitle className={styles.title}>{target.kind === 'folder' ? `Make “${shownName}” a space` : 'New space'}</DialogTitle>
            <DialogDescription className={styles.hint}>Nothing is made until you choose to create it.</DialogDescription>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Close without creating" disabled={creating} onClick={cancel}>
            <X />
          </Button>
          <ol className={styles.steps} aria-label="Steps">
            {steps.map(({ id, label }, index) => (
              <li key={id}>
                <Button
                  variant="ghost"
                  className={`${styles.step} ${index <= at ? styles.reached : ''}`}
                  aria-label={`Step ${index + 1}: ${label}`}
                  aria-current={index === at ? 'step' : undefined}
                  disabled={creating}
                  onClick={() => goTo(index)}
                >
                  <span className={styles.bar} />
                  <span className={styles.stepLabel}>{label}</span>
                </Button>
              </li>
            ))}
          </ol>
        </header>

        <div className={styles.body}>
          <div ref={panel} className={styles.panel} onKeyDown={onPanelKey}>
            <div key={step.id} className={`${styles.content} ${styles[direction]}`}>
              <div className={styles.question}>
                <span id={progressId} className={styles.hint}>
                  Step {at + 1} of {steps.length}
                </span>
                <h2 ref={heading} tabIndex={-1} aria-describedby={`${progressId} ${ids}text`}>
                  {step.title}
                </h2>
                <p id={`${ids}text`}>{step.text}</p>
              </div>

              {step.id === 'name' && (
                <form
                  className={styles.fields}
                  onSubmit={(event) => {
                    event.preventDefault()
                    advance()
                  }}
                >
                  <label className={styles.field}>
                    <span>Name</span>
                    <Input
                      ref={input}
                      aria-label="Space name"
                      placeholder="Biology, Spanish, Exam in May…"
                      value={name}
                      disabled={creating}
                      aria-invalid={problem !== null}
                      aria-describedby={problem ? problemId : undefined}
                      onChange={(event) => {
                        setName(event.target.value)
                        setProblem(null)
                      }}
                    />
                  </label>
                  {problem && (
                    <p id={problemId} role="alert" className={styles.problem}>
                      {problem.text}
                    </p>
                  )}
                  <LocationField
                    value={parent}
                    folders={folders}
                    disabled={creating}
                    onChange={(path) => {
                      setParent(path)
                      setProblem(null)
                    }}
                  />
                </form>
              )}

              {step.id === 'icon' && <SpaceIconPicker value={design.icon} onChange={pickIcon} />}

              {step.id === 'look' && <SpaceLookFields look={design} onChange={(look) => setDesign(withLook(design, look))} />}

              {step.id === 'start' && (
                <SpaceStartCards
                  standard={
                    target.kind === 'folder'
                      ? 'Statistics, then its decks, folders, notes and PDFs, each in a group.'
                      : 'Statistics to begin with, and ideas for what to add first.'
                  }
                  chosen={design.template}
                  onChoose={(template) => setDesign({ ...design, template })}
                />
              )}

              {step.id === 'pace' && (
                <StudyPacePicker value={chosenLimits ?? storedLimits} onChange={setChosenLimits} newCards={newCards} playful={defaults.playful} disabled={creating} />
              )}

              {step.id === 'plugins' && <PluginSpaceSetups name={shownName} values={setups} disabled={creating} onChange={setSetups} onEscape={cancel} />}
            </div>
          </div>
          <SpacePreview name={shownName} space={space} start={design.template?.id ?? 'overview'} playful={defaults.playful} />
        </div>

        {step.id !== 'name' && problem && (
          <p role="alert" className={`${styles.problem} ${styles.failure}`}>
            {problem.text}
          </p>
        )}

        <footer className={styles.footer}>
          {at === 0 ? (
            <Button variant="ghost" disabled={creating} onClick={cancel}>
              Cancel
            </Button>
          ) : (
            <Button variant="ghost" disabled={creating} onClick={() => goTo(at - 1)}>
              <ArrowLeft /> Back
            </Button>
          )}
          <span className={styles.spacer} />
          {!last && (
            <Button variant="outline" disabled={busy} title="Create the space now, with the defaults for the steps left" onClick={() => void create()}>
              Skip and create
            </Button>
          )}
          <Button
            ref={next}
            disabled={busy}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.repeat) event.preventDefault()
            }}
            onClick={advance}
          >
            {last ? (
              <>
                <Check /> Create space
              </>
            ) : (
              <>
                Next <ArrowRight />
              </>
            )}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
