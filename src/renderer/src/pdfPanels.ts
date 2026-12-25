import { PDF_COLORS, type PdfAnnotationColor } from '../../shared/pdfs'

export const PDF_PANELS = 'pdfPanels'

export type PdfSidebarTab = 'pages' | 'contents'
export type PdfPanelTab = 'annotations' | 'note'
export type PdfSide = 'sidebar' | 'panel'
export type PdfRoom = 'wide' | 'compact' | 'narrow'

export interface PdfPanels {
  sidebar: boolean
  sidebarTab: PdfSidebarTab
  panel: boolean
  panelTab: PdfPanelTab
  color: PdfAnnotationColor
}

export function readPdfPanels(stored: unknown): PdfPanels {
  const { sidebar, sidebarTab, panel, panelTab, color } = (stored && typeof stored === 'object' ? stored : {}) as Partial<PdfPanels>
  return {
    sidebar: sidebar !== false,
    sidebarTab: sidebarTab === 'contents' ? 'contents' : 'pages',
    panel: panel === true,
    panelTab: panelTab === 'note' ? 'note' : 'annotations',
    color: PDF_COLORS.find((c) => c.id === color)?.id ?? 'yellow'
  }
}

const COMPACT_BELOW = 1100
const NARROW_BELOW = 560

export const roomFor = (width: number): PdfRoom => (width < NARROW_BELOW ? 'narrow' : width < COMPACT_BELOW ? 'compact' : 'wide')

export function visibleSides(open: Pick<PdfPanels, 'sidebar' | 'panel'>, room: PdfRoom, lastOpened: PdfSide | null): Record<PdfSide, boolean> {
  if (room === 'wide') return { sidebar: open.sidebar, panel: open.panel }
  if (room === 'narrow') return { sidebar: open.sidebar && lastOpened === 'sidebar', panel: open.panel && lastOpened === 'panel' }
  const panel = open.panel && (lastOpened === 'panel' || !open.sidebar)
  return { sidebar: open.sidebar && !panel, panel }
}
