import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { THEME_VARIABLES } from '../../shared/pluginThemes'

it('only allows variables that styles.css declares', () => {
  const css = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'src', 'styles.css'), 'utf8')
  for (const name of Object.keys(THEME_VARIABLES)) expect(css, name).toMatch(new RegExp(`^\\s*${name}\\s*:`, 'm'))
})
