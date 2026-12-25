import { describe, expect, it } from 'vitest'
import { readPdfPanels, roomFor, visibleSides } from './pdfPanels'

describe('readPdfPanels', () => {
  it('shows only the page list at first', () => {
    expect(readPdfPanels(undefined)).toEqual({ sidebar: true, sidebarTab: 'pages', panel: false, panelTab: 'annotations', color: 'yellow' })
  })

  it('keeps what is stored and replaces what it does not know', () => {
    expect(readPdfPanels({ sidebar: false, sidebarTab: 'contents', panel: true, panelTab: 'other', color: 'teal' })).toEqual({
      sidebar: false,
      sidebarTab: 'contents',
      panel: true,
      panelTab: 'annotations',
      color: 'yellow'
    })
  })
})

describe('visibleSides', () => {
  const both = { sidebar: true, panel: true }

  it('shows both sides when there is room', () => {
    expect(visibleSides(both, roomFor(1400), null)).toEqual(both)
  })

  it('shows one side at a time in a compact viewer, the last one opened', () => {
    expect(visibleSides(both, roomFor(776), null)).toEqual({ sidebar: true, panel: false })
    expect(visibleSides(both, roomFor(776), 'panel')).toEqual({ sidebar: false, panel: true })
    expect(visibleSides({ sidebar: false, panel: true }, roomFor(776), null)).toEqual({ sidebar: false, panel: true })
  })

  it('leaves a narrow viewer to the page until a side is opened', () => {
    expect(visibleSides(both, roomFor(400), null)).toEqual({ sidebar: false, panel: false })
    expect(visibleSides(both, roomFor(400), 'sidebar')).toEqual({ sidebar: true, panel: false })
  })
})
