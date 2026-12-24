import { useEffect, useState } from 'react'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  CropIcon,
  EllipsisIcon,
  FilePlus2Icon,
  KeyboardIcon,
  LayersIcon,
  MessageSquarePlusIcon,
  PanelLeftIcon,
  PanelRightIcon,
  SearchIcon,
  ZoomInIcon,
  ZoomOutIcon,
  type LucideIcon
} from 'lucide-react'
import type { PdfLayout, PdfZoom } from '../pdfDocumentViewer'
import type { PdfTool } from './PdfPageMarks'
import { Tip } from './PdfParts'
import { Button } from './shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from './shadcn/dropdown-menu'
import styles from '../css/PdfViewer.module.css'

const TOOLS: { id: PdfTool; label: string; hint: string; keys: string; Icon: LucideIcon }[] = [
  { id: 'region', label: 'Region', hint: 'Mark a figure or formula', keys: 'R', Icon: CropIcon },
  { id: 'note', label: 'Pin', hint: 'Pin a comment to the page', keys: 'P', Icon: MessageSquarePlusIcon }
]

const ZOOM_PRESETS: { value: PdfZoom; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'page-fit', label: 'Fit page' },
  { value: 'page-width', label: 'Fit width' }
]
const ZOOM_PERCENTS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]

interface ToolbarProps {
  page: number
  numPages: number
  scale: number
  zoom: PdfZoom
  layout: PdfLayout
  tool: PdfTool | null
  searching: boolean
  sidebarShown: boolean
  panelShown: boolean
  noteLabel: string
  onSidebar: () => void
  onPanel: () => void
  onPage: (page: number) => void
  onZoom: (zoom: PdfZoom) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onLayout: (layout: PdfLayout) => void
  onTool: (tool: PdfTool | null) => void
  onSearch: () => void
  onPageToNote: () => void
  onPageToCard: () => void
  onCopyPage: () => void
  onShortcuts: () => void
}

export function PdfToolbar(props: ToolbarProps) {
  const { page, numPages, tool, searching, sidebarShown, panelShown } = props
  return (
    <header className={styles.toolbar}>
      <div className={styles.section}>
        <ToggleButton label={sidebarShown ? 'Hide sidebar' : 'Show sidebar'} name="Sidebar" Icon={PanelLeftIcon} on={sidebarShown} onClick={props.onSidebar} />
        <PageField page={page} numPages={numPages} onPage={props.onPage} />
        <ZoomControl {...props} />
      </div>

      <div className={styles.section} role="group" aria-label="Mark up">
        {TOOLS.map(({ id, label, hint, keys, Icon }) => (
          <Tip key={id} label={hint} keys={keys}>
            <Button
              size="sm"
              variant="ghost"
              aria-label={label}
              aria-pressed={tool === id}
              className={tool === id ? styles.pressed : undefined}
              onClick={() => props.onTool(tool === id ? null : id)}
            >
              <Icon />
              <span className={styles.label}>{label}</span>
            </Button>
          </Tip>
        ))}
      </div>

      <div className={styles.section}>
        <ToggleButton label="Find in PDF" keys="⌘F" name="Find in PDF" Icon={SearchIcon} on={searching} onClick={props.onSearch} />
        <ToggleButton
          label={panelShown ? 'Hide annotations and note' : 'Show annotations and note'}
          name="Annotations and note"
          Icon={PanelRightIcon}
          on={panelShown}
          onClick={props.onPanel}
        />
        <MoreMenu {...props} />
      </div>
    </header>
  )
}

function ToggleButton({ label, keys, name, Icon, on, onClick }: { label: string; keys?: string; name: string; Icon: LucideIcon; on: boolean; onClick: () => void }) {
  return (
    <Tip label={label} keys={keys}>
      <Button size="icon-sm" variant="ghost" aria-label={name} aria-pressed={on} className={on ? styles.pressed : undefined} onClick={onClick}>
        <Icon />
      </Button>
    </Tip>
  )
}

function PageField({ page, numPages, onPage }: { page: number; numPages: number; onPage: (page: number) => void }) {
  const [input, setInput] = useState(String(page))
  useEffect(() => setInput(String(page)), [page])

  const commit = (): void => {
    const parsed = Number.parseInt(input, 10)
    if (Number.isFinite(parsed) && parsed !== page) onPage(parsed)
    setInput(String(page))
  }

  return (
    <div className={styles.pageField}>
      <Tip label="Previous page" keys="←">
        <Button size="icon-xs" variant="ghost" aria-label="Previous page" className={styles.step} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeftIcon />
        </Button>
      </Tip>
      <input
        className={styles.pageInput}
        aria-label="Current page"
        inputMode="numeric"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <span className={styles.pageTotal}>of {numPages || '–'}</span>
      <Tip label="Next page" keys="→">
        <Button size="icon-xs" variant="ghost" aria-label="Next page" className={styles.step} disabled={page >= numPages} onClick={() => onPage(page + 1)}>
          <ChevronRightIcon />
        </Button>
      </Tip>
    </div>
  )
}

function ZoomControl({ scale, zoom, onZoom, onZoomIn, onZoomOut }: ToolbarProps) {
  const choose = (value: string): void => onZoom(ZOOM_PRESETS.find((preset) => preset.value === value)?.value ?? Number(value))
  return (
    <div className={styles.zoomControl}>
      <Tip label="Zoom out" keys="−">
        <Button size="icon-xs" variant="ghost" aria-label="Zoom out" className={styles.step} onClick={onZoomOut}>
          <ZoomOutIcon />
        </Button>
      </Tip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" data-slot="zoom-menu" aria-label="Zoom" className={styles.zoomLabel}>
            {Math.round(scale * 100)}%
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className={styles.zoomMenu}>
          <DropdownMenuRadioGroup value={String(zoom)} onValueChange={choose}>
            {ZOOM_PRESETS.map(({ value, label }) => (
              <DropdownMenuRadioItem key={label} value={String(value)}>
                {label}
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            {ZOOM_PERCENTS.map((value) => (
              <DropdownMenuRadioItem key={value} value={String(value)}>
                {value * 100}%
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Tip label="Zoom in" keys="+">
        <Button size="icon-xs" variant="ghost" aria-label="Zoom in" className={styles.step} onClick={onZoomIn}>
          <ZoomInIcon />
        </Button>
      </Tip>
    </div>
  )
}

function MoreMenu({ page, layout, noteLabel, onLayout, onPageToNote, onPageToCard, onCopyPage, onShortcuts }: ToolbarProps) {
  return (
    <DropdownMenu>
      <Tip label="More">
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="More">
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className={styles.menu}>
        <DropdownMenuLabel>Page {page}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={onPageToNote}>
          <FilePlus2Icon /> {noteLabel}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onPageToCard}>
          <LayersIcon /> Make a flashcard…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onCopyPage}>
          <CopyIcon /> Copy image & reference
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Layout</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={layout} onValueChange={(v) => onLayout(v === 'single' ? 'single' : 'continuous')}>
          <DropdownMenuRadioItem value="continuous">Scroll through all pages</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="single">One page at a time</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onShortcuts}>
          <KeyboardIcon /> Keyboard shortcuts
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
