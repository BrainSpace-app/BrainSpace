import { findFolder, type ContentNode } from '../../shared/folders'
import { nameProblem, parentPath } from '../../shared/notes'
import { generateSpace, lookOf, unsorted, withLook, type Space, type SpaceDefaults, type SpaceLook } from '../../shared/spaces'
import { applyTemplate, type SpaceTemplate } from '../../shared/spaceTemplates'
import type { NoteContents } from './noteContents'

export type SpaceTarget = { kind: 'new'; parent: string } | { kind: 'folder'; path: string }

export type SpacePlace = { kind: 'new'; parent: string; name: string } | { kind: 'folder'; path: string }

export interface SpaceDesign extends SpaceLook {
  icon: string | undefined
  template: SpaceTemplate | null
}

export type SpaceStepId = 'name' | 'icon' | 'look' | 'start' | 'pace' | 'plugins'

export interface SpaceStep {
  id: SpaceStepId
  label: string
  title: string
  text: string
}

const STEPS: readonly SpaceStep[] = [
  { id: 'name', label: 'Name', title: 'What is it about?', text: 'Name the space after a subject, a course or an exam.' },
  { id: 'icon', label: 'Icon', title: 'Pick an icon', text: 'It marks the space in the sidebar, on its tile and at the top of its page.' },
  { id: 'look', label: 'Background', title: 'Choose a background', text: 'Every page in the space gets this background.' },
  { id: 'start', label: 'Start', title: 'What should it start with?', text: 'You can add, move and remove everything later.' },
  { id: 'pace', label: 'Daily goal', title: 'How much a day?', text: 'You can change it any time.' }
]

const PLUGIN_STEP: SpaceStep = {
  id: 'plugins',
  label: 'Plug-ins',
  title: 'Connect your plug-ins',
  text: 'This is optional. It takes effect once the space is made.'
}

export function stepsFor(target: SpaceTarget, withPlugins: boolean): readonly SpaceStep[] {
  const steps = target.kind === 'new' ? STEPS : STEPS.filter((step) => step.id !== 'name')
  return withPlugins ? [...steps, PLUGIN_STEP] : steps
}

export const startingDesign = (defaults: SpaceDefaults): SpaceDesign => ({
  icon: undefined,
  ...lookOf(defaults),
  template: null
})

export function namesIn({ notes, pdfs, files }: NoteContents, folder: string): string[] {
  const entries = folder ? (findFolder(notes, folder)?.children ?? []) : notes
  const others = [...pdfs, ...files].filter((file) => parentPath(file.path) === folder)
  return [...entries, ...others].map(({ path }) => path.split('/').at(-1)!)
}

const comparable = (name: string): string => name.trim().normalize('NFC').toLowerCase()

export function spaceNameProblem(name: string, taken: readonly string[]): string | null {
  const problem = nameProblem(name)
  if (problem) return problem
  return taken.some((other) => comparable(other) === comparable(name)) ? `“${name.trim()}” already exists here. Choose another name or location.` : null
}

export function plannedSpace(template: SpaceTemplate | null, children: readonly ContentNode[], defaults: SpaceDefaults): Space {
  const standard = generateSpace(children, defaults)
  if (!template) return standard
  const blank: Space = { ...standard, groups: [] }
  const files = children.flatMap((node) => (node.kind === 'pdf' || node.kind === 'file' ? [node.entry.path] : []))
  return applyTemplate(blank, template, unsorted(blank, children, files))
}

export const designedSpace = (planned: Space, design: SpaceDesign): Space => ({ ...withLook(planned, design), ...(design.icon && { icon: design.icon }) })
