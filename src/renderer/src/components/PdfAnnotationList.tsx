import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckIcon, CopyIcon, CropIcon, EllipsisIcon, FilePlus2Icon, HighlighterIcon, LayersIcon, MessageSquarePlusIcon, Trash2Icon } from 'lucide-react'
import { PDF_COLORS, type PdfAnnotation } from '../../../shared/pdfs'
import { scrollBehavior } from '../motion'
import { INK_CLASS, KINDS, Tip, type AnnotationActions } from './PdfParts'
import { Button } from './shadcn/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'
import styles from '../css/PdfViewer.module.css'

type Scope = 'page' | 'all'

const HINTS = [
  { Icon: HighlighterIcon, text: 'Select text to highlight it' },
  { Icon: CropIcon, text: 'Mark a figure with Region' },
  { Icon: MessageSquarePlusIcon, text: 'Comment on a spot with Pin' }
]

export function PdfAnnotationList({
  annotations,
  page,
  selectedId,
  noteLabel,
  actionsFor,
  onFocus,
  onPage
}: {
  annotations: PdfAnnotation[]
  page: number
  selectedId: string | null
  noteLabel: string
  actionsFor: (ann: PdfAnnotation) => AnnotationActions
  onFocus: (ann: PdfAnnotation) => void
  onPage: (page: number) => void
}) {
  const [scope, setScope] = useState<Scope>('all')
  const listRef = useRef<HTMLDivElement>(null)

  const groups = useMemo(() => {
    const byPage = new Map<number, PdfAnnotation[]>()
    const shown = scope === 'page' ? annotations.filter((a) => a.page === page) : annotations
    for (const ann of [...shown].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)) byPage.set(ann.page, [...(byPage.get(ann.page) ?? []), ann])
    return [...byPage]
  }, [annotations, scope, page])

  useEffect(() => {
    listRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() })
  }, [page])

  useEffect(() => {
    listRef.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() })
  }, [selectedId])

  if (annotations.length === 0) return <NoAnnotations />
  return (
    <div className={styles.annPanel}>
      <ToggleGroup
        type="single"
        value={scope}
        onValueChange={(v) => (v === 'page' || v === 'all') && setScope(v)}
        aria-label="Show annotations for"
        className={styles.scopeToggle}
      >
        <ToggleGroupItem value="all" className={styles.scopeItem}>
          All pages
        </ToggleGroupItem>
        <ToggleGroupItem value="page" className={styles.scopeItem}>
          This page
        </ToggleGroupItem>
      </ToggleGroup>
      <div ref={listRef} className={styles.annList}>
        {groups.length === 0 && <p className={styles.emptyPage}>Nothing on page {page} yet</p>}
        {groups.map(([pageNum, list]) => (
          <section key={pageNum} className={styles.annGroup}>
            <button
              type="button"
              data-slot="page-link"
              className={`${styles.annGroupHead} ${pageNum === page ? styles.annGroupCurrent : ''}`}
              aria-current={pageNum === page ? 'page' : undefined}
              onClick={() => onPage(pageNum)}
            >
              Page {pageNum}
            </button>
            {list.map((ann) => (
              <AnnotationCard key={ann.id} ann={ann} selected={ann.id === selectedId} noteLabel={noteLabel} actions={actionsFor(ann)} onFocus={() => onFocus(ann)} />
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}

function NoAnnotations() {
  return (
    <div className={styles.empty}>
      <HighlighterIcon className={styles.emptyIcon} />
      <p className={styles.emptyTitle}>No annotations yet</p>
      <ul className={styles.emptyHints}>
        {HINTS.map(({ Icon, text }) => (
          <li key={text}>
            <Icon className={styles.emptyHintIcon} /> {text}
          </li>
        ))}
      </ul>
    </div>
  )
}

function AnnotationCard({
  ann,
  selected,
  noteLabel,
  actions,
  onFocus
}: {
  ann: PdfAnnotation
  selected: boolean
  noteLabel: string
  actions: AnnotationActions
  onFocus: () => void
}) {
  const { label, Icon } = KINDS[ann.kind]
  return (
    <article
      data-selected={selected || undefined}
      className={`${styles.annCard} ${INK_CLASS[ann.color]} ${selected ? styles.annCardSelected : ''}`}
      onClick={onFocus}
    >
      <div className={styles.annCardHead}>
        <span className={styles.annKind}>
          <span className={styles.annKindIcon}>
            <Icon />
          </span>
          {label}
        </span>
        <div className={styles.annActions} onClick={(e) => e.stopPropagation()}>
          <Tip label={noteLabel}>
            <Button size="icon-xs" variant="ghost" aria-label={noteLabel} onClick={actions.onNote}>
              <FilePlus2Icon />
            </Button>
          </Tip>
          <Tip label="Make a flashcard">
            <Button size="icon-xs" variant="ghost" aria-label="Make a flashcard" onClick={actions.onCard}>
              <LayersIcon />
            </Button>
          </Tip>
          <AnnotationMenu ann={ann} actions={actions} />
        </div>
      </div>
      {ann.quote && <blockquote className={styles.annQuote}>{ann.quote}</blockquote>}
      <textarea
        className={styles.annComment}
        aria-label="Comment"
        placeholder="Add a comment…"
        rows={1}
        value={ann.comment}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => actions.onComment(e.target.value)}
      />
    </article>
  )
}

function AnnotationMenu({ ann, actions }: { ann: PdfAnnotation; actions: AnnotationActions }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-xs" variant="ghost" aria-label="More actions">
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={styles.menu}>
        <DropdownMenuItem onSelect={actions.onCopy}>
          <CopyIcon /> Copy image & reference
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Color</DropdownMenuLabel>
        {PDF_COLORS.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => actions.onColor(c.id)}>
            <span className={`${styles.inkDot} ${INK_CLASS[c.id]}`} /> {c.label}
            {ann.color === c.id && <CheckIcon className={styles.menuCheck} />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={actions.onDelete}>
          <Trash2Icon /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
