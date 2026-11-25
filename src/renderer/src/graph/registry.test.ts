import { describe, expect, it } from 'vitest'
import { GRAPH_VIEWS, readView, viewOf } from './registry'

describe('the card graph\'s views', () => {
  it('have ids of letters only, each its own: they name the stored choice and the remembered places', () => {
    const ids = GRAPH_VIEWS.map((v) => v.id)
    for (const id of ids) expect(id).toMatch(/^[a-z][a-zA-Z]*$/)
    expect(new Set(ids).size).toBe(ids.length)
    for (const view of GRAPH_VIEWS) expect(view.label).not.toBe('')
  })

  it('reads a stored choice, and takes the first view for none or one that is gone', () => {
    for (const view of GRAPH_VIEWS) expect(readView(view.id)).toBe(view.id)
    expect(readView(undefined)).toBe(GRAPH_VIEWS[0].id)
    expect(readView('gone')).toBe(GRAPH_VIEWS[0].id)
    expect(readView(3)).toBe(GRAPH_VIEWS[0].id)
    expect(viewOf('gone')).toBe(GRAPH_VIEWS[0])
    expect(viewOf('map').id).toBe('map')
  })
})
