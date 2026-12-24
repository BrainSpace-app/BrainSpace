import { findFolder, type ContentNode } from '../../shared/folders'
import { nameProblem, parentPath } from '../../shared/notes'
import { generateSpace, unsorted, type Space, type SpaceColor, type SpaceDefaults, type SpacePattern } from '../../shared/spaces'
import { applyTemplate, type SpaceTemplate } from '../../shared/spaceTemplates'
import type { NoteContents } from './noteContents'

export type SpaceTarget = { kind: 'new'; parent: string } | { kind: 'folder'; path: string }

export type SpacePlace = { kind: 'new'; parent: string; name: string } | { kind: 'folder'; path: string }

export interface SpaceDesign {
  icon: string | undefined
  color: SpaceColor
  pattern: SpacePattern
  template: SpaceTemplate | null
}

export type SpaceStepId = 'name' | 'icon' | 'look' | 'start' | 'pace'

export interface SpaceStep {
  id: SpaceStepId
  label: string
  title: string
  text: string
}

const STEPS: readonly SpaceStep[] = [
  { id: 'name', label: 'Name', title: 'What is it about?', text: 'Name the space after a subject, a course or an exam.' },
  { id: 'icon', label: 'Icon', title: 'Pick an icon', text: 'It marks the space in the sidebar, on its tile and at the top of its page.' },
  { id: 'look', label: 'Background', title: 'Choose a background', text: 'Every page in the space gets this color and pattern.' },
  { id: 'start', label: 'Start', title: 'What should it start with?', text: 'You can add, move and remove everything later.' },
  { id: 'pace', label: 'Daily goal', title: 'How much a day?', text: 'It keeps your study days even. You can change it any time under Daily limits.' }
]

export const stepsFor = (target: SpaceTarget): readonly SpaceStep[] => (target.kind === 'new' ? STEPS : STEPS.filter((step) => step.id !== 'name'))

export const startingDesign = (defaults: SpaceDefaults): SpaceDesign => ({
  icon: undefined,
  color: defaults.color,
  pattern: defaults.pattern,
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

export function designedSpace(design: SpaceDesign, children: readonly ContentNode[], defaults: SpaceDefaults): Space {
  const { icon, color, pattern, template } = design
  const standard: Space = { ...generateSpace(children, { ...defaults, color, pattern }), ...(icon && { icon }) }
  if (!template) return standard
  const blank: Space = { ...standard, groups: [] }
  const files = children.flatMap((node) => (node.kind === 'pdf' || node.kind === 'file' ? [node.entry.path] : []))
  return applyTemplate(blank, template, unsorted(blank, children, files))
}
