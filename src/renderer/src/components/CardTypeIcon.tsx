import {
  CableIcon,
  CircleCheckBigIcon,
  KeyboardIcon,
  ListChecksIcon,
  ListOrderedIcon,
  RectangleHorizontalIcon,
  TextCursorInputIcon,
  type LucideIcon
} from 'lucide-react'
import { TYPE_LABELS, type CardType } from '../../../shared/cardTypes'
import styles from '../css/CardTypes.module.css'

export const TYPE_ICONS: Record<CardType, LucideIcon> = {
  basic: RectangleHorizontalIcon,
  choice: ListChecksIcon,
  trueFalse: CircleCheckBigIcon,
  matching: CableIcon,
  cloze: TextCursorInputIcon,
  ordering: ListOrderedIcon,
  typed: KeyboardIcon
}

/** One line on what each type asks, for hints. */
export const TYPE_HINTS: Record<CardType, string> = {
  basic: 'Recall the answer, then show it',
  choice: 'Pick the right options',
  trueFalse: 'Decide if a statement is right',
  matching: 'Connect items of two columns',
  cloze: 'Fill in the gaps of a sentence',
  ordering: 'Put steps into order',
  typed: 'Type a short answer'
}

export function CardTypeIcon({ type, size = 15 }: { type: CardType; size?: number }) {
  const Icon = TYPE_ICONS[type]
  return <Icon size={size} strokeWidth={2} aria-hidden />
}

/** The type as a small pill with its icon. */
export function TypeTag({ type }: { type: CardType }) {
  return (
    <span className={styles.typeTag}>
      <CardTypeIcon type={type} size={13} />
      {TYPE_LABELS[type]}
    </span>
  )
}
