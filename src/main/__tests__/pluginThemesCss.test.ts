import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { THEME_VARIABLES } from '../../shared/pluginThemes'

it('only allows variables that the app styles declare', () => {
  const css = ['theme.css', 'styles.css'].map((file) => readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'src', file), 'utf8')).join('\n')
  for (const name of Object.keys(THEME_VARIABLES)) expect(css, name).toMatch(new RegExp(`^\\s*${name}\\s*:`, 'm'))
})
