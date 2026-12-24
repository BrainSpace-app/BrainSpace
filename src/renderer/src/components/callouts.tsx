import { WidgetType } from '@codemirror/view'
import {
  Bug, Check, CircleCheck, CircleHelp, ClipboardList, Flame, Info, List, Pencil, Quote, TriangleAlert, X, Zap,
  type LucideIcon
} from 'lucide-react'
import { createRoot } from 'react-dom/client'
import styles from '../css/MarkdownEditor.module.css'

type Tone = 'accent' | 'good' | 'hard' | 'again' | 'muted'
type Kind = { icon: LucideIcon; tone: Tone }

const note: Kind = { icon: Pencil, tone: 'accent' }
const abstract: Kind = { icon: ClipboardList, tone: 'accent' }
const tip: Kind = { icon: Flame, tone: 'good' }
const success: Kind = { icon: Check, tone: 'good' }
const question: Kind = { icon: CircleHelp, tone: 'hard' }
const warning: Kind = { icon: TriangleAlert, tone: 'hard' }
const failure: Kind = { icon: X, tone: 'again' }
const danger: Kind = { icon: Zap, tone: 'again' }
const quote: Kind = { icon: Quote, tone: 'muted' }

/** Obsidian's callout types and their aliases; an unknown type shows as a note. */
const KINDS: Record<string, Kind> = {
  note, abstract, summary: abstract, tldr: abstract,
  info: { icon: Info, tone: 'accent' },
  todo: { icon: CircleCheck, tone: 'accent' },
  tip, hint: tip, important: tip,
  success, check: success, done: success,
  question, help: question, faq: question,
  warning, caution: warning, attention: warning,
  failure, fail: failure, missing: failure,
  danger, error: danger,
  bug: { icon: Bug, tone: 'again' },
  example: { icon: List, tone: 'accent' },
  quote, cite: quote
}

export type Callout = Kind & {
  name: string
  /** Where `[!type]` and the spaces around it sit, from the quote's `>`. */
  markFrom: number
  markTo: number
  hasTitle: boolean
}

/** `quote` starts at the quote's own `>`, which may follow a list mark or an outer quote. */
export function calloutOf(quote: string): Callout | null {
  const match = /^(> ?)(\s*\[!([\w-]+)\][+-]?(?:\s+|$))(.*)$/.exec(quote)
  if (!match) return null
  const name = match[3].toLowerCase()
  return {
    ...(KINDS[name] ?? note),
    name,
    markFrom: match[1].length,
    markTo: match[1].length + match[2].length,
    hasTitle: match[4].trim() !== ''
  }
}

/** The callout's icon, and its type as the title when the line gives none. */
export class CalloutTitle extends WidgetType {
  constructor(readonly callout: Callout) { super() }
  eq(other: CalloutTitle): boolean {
    return other.callout.name === this.callout.name && other.callout.hasTitle === this.callout.hasTitle
  }
  toDOM(): HTMLElement {
    const box = document.createElement('span')
    const icon = document.createElement('span')
    icon.className = styles.calloutIcon
    box.append(icon)
    if (!this.callout.hasTitle) box.append(this.callout.name[0].toUpperCase() + this.callout.name.slice(1))
    const root = createRoot(icon)
    const Icon = this.callout.icon
    root.render(<Icon aria-hidden />)
    ;(box as HTMLElement & { unmount?: () => void }).unmount = () => setTimeout(() => root.unmount())
    return box
  }
  destroy(dom: HTMLElement): void { (dom as HTMLElement & { unmount?: () => void }).unmount?.() }
}
