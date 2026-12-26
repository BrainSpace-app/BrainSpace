import { newGroup, newId, newModule, onlyStarterGroup, type Space, type SpaceGroup, type SpaceModule, type SpaceModuleKind } from './spaces'

type ContentKind = 'deck' | 'folder' | 'note' | 'file'

type TemplateWidget = Exclude<SpaceModuleKind, { kind: ContentKind | 'image' | 'todo' }> | { kind: 'todo'; title: string; items: readonly string[] }

interface TemplateGroup {
  title: string
  alsoNamed?: readonly string[]
  takes?: ContentKind
  widgets: readonly TemplateWidget[]
}

export type SpaceTemplateId = 'lecture' | 'language' | 'exam' | 'empty'

export interface SpaceTemplate {
  id: SpaceTemplateId
  name: string
  description: string
  groups: readonly TemplateGroup[]
}

export const SPACE_TEMPLATES: readonly SpaceTemplate[] = [
  {
    id: 'lecture',
    name: 'Lecture',
    description: 'Slides, decks, notes, to-dos and the exam date.',
    groups: [
      { title: 'Slides', alsoNamed: ['PDFs'], takes: 'file', widgets: [] },
      { title: 'Decks', takes: 'deck', widgets: [] },
      { title: 'Notes', takes: 'note', widgets: [] },
      {
        title: 'To-dos',
        widgets: [{ kind: 'todo', title: 'Every week', items: ['Go through the slides', 'Make cards from the slides', 'Study the due cards'] }]
      },
      {
        title: 'Exam',
        widgets: [{ kind: 'exam', title: '', date: null }, { kind: 'calendar' }]
      }
    ]
  },
  {
    id: 'language',
    name: 'Language',
    description: 'Vocabulary, grammar and statistics.',
    groups: [
      { title: 'Vocabulary', takes: 'deck', widgets: [] },
      { title: 'Grammar', takes: 'note', widgets: [] },
      { title: 'Statistics', widgets: [{ kind: 'stats' }, { kind: 'heatmap' }] }
    ]
  },
  {
    id: 'exam',
    name: 'Exam prep',
    description: 'Countdown, progress, to-dos, decks and bookmarked cards.',
    groups: [
      { title: 'Exam', widgets: [{ kind: 'exam', title: '', date: null }] },
      { title: 'Progress', widgets: [{ kind: 'progress' }, { kind: 'counts' }] },
      {
        title: 'To-dos',
        widgets: [{ kind: 'todo', title: 'Before the exam', items: ['List the topics of the exam', 'Solve a past exam', 'Go through the bookmarked cards'] }]
      },
      { title: 'Decks', takes: 'deck', widgets: [] },
      { title: 'Bookmarks', widgets: [{ kind: 'bookmarks' }] }
    ]
  },
  {
    id: 'empty',
    name: 'Empty',
    description: 'One blank group to fill yourself.',
    groups: [{ title: 'Things', widgets: [] }]
  }
]

const toModule = (widget: TemplateWidget): SpaceModule =>
  newModule(widget.kind === 'todo' ? { ...widget, items: widget.items.map((text) => ({ id: newId(), text, done: false })) } : widget)

const contentKey = (kind: SpaceModuleKind): string | null => (kind.kind === 'deck' ? `deck:${kind.deckId}` : 'path' in kind ? `path:${kind.path}` : null)

const normalized = (title: string): string => title.trim().toLowerCase()

const findGroup = (groups: readonly SpaceGroup[], { title, alsoNamed = [] }: TemplateGroup): SpaceGroup | undefined =>
  [title, ...alsoNamed].map((name) => groups.find((g) => !g.private && normalized(g.title) === normalized(name))).find((g) => g !== undefined)

function notShown(space: Space, content: readonly SpaceModuleKind[]): SpaceModuleKind[] {
  const seen = new Set(space.groups.flatMap((g) => g.modules).map(contentKey))
  return content.filter((kind) => {
    const key = contentKey(kind)
    if (key === null || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function applyTemplate(space: Space, template: SpaceTemplate, content: readonly SpaceModuleKind[]): Space {
  const isNew = content.length === 0 && onlyStarterGroup(space.groups)
  const loose = notShown(space, content)
  let groups = isNew ? [] : space.groups
  for (const wanted of template.groups) {
    const taken = loose.filter((kind) => kind.kind === wanted.takes).map(newModule)
    const existing = findGroup(groups, wanted)
    if (!existing) groups = [...groups, newGroup(wanted.title, [...wanted.widgets.map(toModule), ...taken])]
    else if (taken.length) groups = groups.map((g) => (g.id === existing.id ? { ...g, collapsed: false, modules: [...g.modules, ...taken] } : g))
  }
  return groups === space.groups ? space : { ...space, groups }
}
