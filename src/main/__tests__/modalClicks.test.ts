import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Radix sets pointer-events: none on the body for as long as a modal dialog of the UI kit (the settings) is open,
// and the app's own modals (Modal, ProgressSteps) sit on the body: without this they cannot be clicked there.
it('keeps the app’s modals clickable over a dialog that makes the rest of the page inert', () => {
  const css = readFileSync(join(import.meta.dirname, '../../renderer/src/styles.css'), 'utf8')
  expect(css).toMatch(/\.backdrop \{[^}]*pointer-events: auto/)
})
