import type { ReactElement } from 'react'
import { CropIcon, HighlighterIcon, MessageSquareIcon, type LucideIcon } from 'lucide-react'
import { PDF_COLORS, type PdfAnnotation, type PdfAnnotationColor } from '../../../shared/pdfs'
import { Tooltip, TooltipContent, TooltipTrigger } from './shadcn/tooltip'
import styles from '../css/PdfViewer.module.css'

export const INK_CLASS: Record<PdfAnnotationColor, string> = {
  yellow: styles.inkYellow,
  green: styles.inkGreen,
  blue: styles.inkBlue,
  pink: styles.inkPink,
  purple: styles.inkPurple
}

export const KINDS: Record<PdfAnnotation['kind'], { label: string; Icon: LucideIcon }> = {
  highlight: { label: 'Highlight', Icon: HighlighterIcon },
  region: { label: 'Region', Icon: CropIcon },
  note: { label: 'Pin', Icon: MessageSquareIcon }
}

export interface AnnotationActions {
  onNote: () => void
  onCard: () => void
  onCopy: () => void
  onColor: (color: PdfAnnotationColor) => void
  onComment: (comment: string) => void
  onDelete: () => void
}

export function Tip({ label, keys, children }: { label: string; keys?: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        <span className={styles.tip}>
          {label}
          {keys && <kbd className={styles.tipKeys}>{keys}</kbd>}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

export function ColorButtons({ value, verb, onPick }: { value: PdfAnnotationColor | null; verb: string; onPick: (color: PdfAnnotationColor) => void }) {
  return (
    <div className={styles.swatches} role="group" aria-label="Color">
      {PDF_COLORS.map((c) => (
        <Tip key={c.id} label={`${verb} ${c.label.toLowerCase()}`}>
          <button
            type="button"
            data-slot="swatch"
            aria-pressed={value === c.id}
            aria-label={`${verb} ${c.label.toLowerCase()}`}
            className={`${styles.swatch} ${INK_CLASS[c.id]}`}
            onClick={() => onPick(c.id)}
          />
        </Tip>
      ))}
    </div>
  )
}
