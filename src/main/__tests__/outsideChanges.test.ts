import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Store } from '../db'
import { watchOutsideChanges } from '../outsideChanges'
import { Service } from '../service'

let dir: string
let app: Store
let other: Store

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-outside-'))
  app = new Store(join(dir, 'brainspace.db'))
  other = new Store(join(dir, 'brainspace.db'))
})
afterEach(() => {
  app.close()
  other.close()
  rmSync(dir, { recursive: true, force: true })
})

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

it('tells when another connection deleted a deck, and not for the app’s own changes', async () => {
  const deck = new Service(app).createDeck('Traps')
  let told = 0
  const stop = watchOutsideChanges(app, () => told++, 10)
  try {
    new Service(app).createDeck('Own')
    await settle()
    expect(told).toBe(0)
    new Service(other).deleteDeck(deck.id)
    await vi.waitFor(() => expect(told).toBe(1))
    expect(new Service(app).decks().map((d) => d.name)).not.toContain('Traps')
  } finally {
    stop()
  }
})
