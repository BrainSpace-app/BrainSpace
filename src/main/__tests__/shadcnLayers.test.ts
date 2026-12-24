import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const renderer = new URL('../../renderer/src/', import.meta.url)
const read = (path: string): string => readFileSync(new URL(path, renderer), 'utf8').replace(/\r\n/g, '\n')
const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

function topLevelPreludes(css: string): string[] {
  const preludes: string[] = []
  let depth = 0
  let prelude = ''
  for (const char of withoutComments(css)) {
    if (char === '{' && depth++ === 0) preludes.push(prelude.trim())
    if (char === '}') depth--
    prelude = depth > 0 || '{};'.includes(char) ? '' : prelude + char
  }
  return preludes
}

const components = readdirSync(new URL('components/shadcn/', renderer)).filter((name) => name.endsWith('.tsx') && !name.endsWith('.test.tsx'))
const modules = [...new Set(components.flatMap((name) => [...read(`components/shadcn/${name}`).matchAll(/css\/([\w-]+\.module\.css)'/g)].map((match) => match[1])))]

describe('cascade layers of the shadcn components', () => {
  it.each(modules)('keeps every rule of %s in a chatControls layer', (name) => {
    const css = read(`css/${name}`)
    expect(css.startsWith('@layer chatBase, chatControls, chatElements, chatViews;\n@layer chatControls.base, chatControls.composed;\n')).toBe(true)
    const outside = topLevelPreludes(css).filter((prelude) => !/^@layer chatControls\.(base|composed)$/.test(prelude) && !prelude.startsWith('@keyframes'))
    expect(outside).toEqual([])
  })

  it("keeps the app's own field and button rules off elements with a data-slot", () => {
    const selectors = topLevelPreludes(read('theme.css')).flatMap((prelude) => prelude.split(/,(?![^(]*\))/)).map((selector) => selector.trim())
    const fields = selectors.filter((selector) => /^(\.inline-form )?(button|input|select|textarea)(?![\w-]|\.)/.test(selector))
    expect(fields.length).toBeGreaterThan(10)
    expect(fields.filter((selector) => !selector.includes(':where(:not([data-slot]))'))).toEqual([])
  })

  it.each(['main.tsx', '../../../mobile/src/ui/main.tsx'])('loads the base styles in %s as plain CSS, since the build drops a CSS module without used classes', (entry) => {
    const sideEffectStyles = [...read(entry).matchAll(/^import '([^']+\.css)'/gm)].map((match) => match[1])
    expect(sideEffectStyles.filter((path) => path.endsWith('/shadcnBase.css'))).toHaveLength(1)
    expect(sideEffectStyles.filter((path) => path.endsWith('.module.css'))).toEqual([])
  })
})
