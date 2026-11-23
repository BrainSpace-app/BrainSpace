import { beforeEach, expect, it, vi } from 'vitest'
import { clearUndo, dropUndo, latestUndo, pushUndo, runUndo, undoLatest } from './undo'

beforeEach(clearUndo)

it('undoes the newest first, each once, also when a toast had offered it', async () => {
  const order: string[] = []
  const first = pushUndo({ label: 'Deleted “Spanish”', undo: () => void order.push('deck') })
  const second = pushUndo({ label: 'Moved “Verbs”', undo: () => void order.push('move') })
  expect(latestUndo()).toBe(second)
  expect(await runUndo()).toBe(second)
  expect(await runUndo(second)).toBeUndefined()
  expect(await runUndo(first)).toBe(first)
  expect(await runUndo()).toBeUndefined()
  expect(order).toEqual(['move', 'deck'])
})

it('says what was undone, or why it could not be', async () => {
  const notify = vi.fn()
  pushUndo({ label: 'Made the deck “Irregular”', undo: () => Promise.reject(new Error('“Irregular” has cards now, so it stays')) })
  pushUndo({ label: 'Added “Text”', undo: () => {} })
  await undoLatest(notify)
  await undoLatest(notify)
  await undoLatest(notify)
  expect(notify.mock.calls).toEqual([['Undone: Added “Text”'], ['“Irregular” has cards now, so it stays', 'error']])
})

it('lets an entry go without undoing it, when its toast is gone', async () => {
  const undo = vi.fn()
  const entry = pushUndo({ label: 'Deleted “Spanish”', undo })
  dropUndo(entry)
  expect(latestUndo()).toBeUndefined()
  expect(await runUndo(entry)).toBeUndefined()
  expect(undo).not.toHaveBeenCalled()
})
