import {
  CableIcon,
  CircleCheckBigIcon,
  KeyboardIcon,
  ListChecksIcon,
  ListOrderedIcon,
  ArrowLeftRightIcon,
  RectangleHorizontalIcon,
  TextCursorInputIcon,
  type LucideIcon
} from 'lucide-react'
import type { CardType } from '../../../shared/cardTypes'

export const TYPE_ICONS: Record<CardType, LucideIcon> = {
  basic: RectangleHorizontalIcon,
  choice: ListChecksIcon,
  trueFalse: CircleCheckBigIcon,
  matching: CableIcon,
  cloze: TextCursorInputIcon,
  ordering: ListOrderedIcon,
  typed: KeyboardIcon,
  reversed: ArrowLeftRightIcon
}

/** One line on what each type asks, for hints. */
export const TYPE_HINTS: Record<CardType, string> = {
  basic: 'Recall the answer, then show it',
  choice: 'Pick the right options',
  trueFalse: 'Decide if a statement is right',
  matching: 'Connect items of two columns',
  cloze: 'Fill in the gaps of a sentence',
  ordering: 'Put steps into order',
  typed: 'Type a short answer',
  reversed: 'Recall the front from the back'
}

export function CardTypeIcon({ type, size = 15 }: { type: CardType; size?: number }) {
  const Icon = TYPE_ICONS[type]
  return <Icon size={size} strokeWidth={2} aria-hidden />
}
