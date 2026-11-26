import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// pdf.js's viewer stylesheet is global once a PDF has been opened, so a rule of its own for a bare class
// (`.sidebar { … }`) also styles the app's element of that name: its .sidebar pinned the app's sidebar to 239px.
it('shares no global class with the rules of pdf.js’s viewer stylesheet', () => {
  const pdfCss = readFileSync(createRequire(import.meta.url).resolve('pdfjs-dist/web/pdf_viewer.css'), 'utf8')
  const appCss = readFileSync(join(import.meta.dirname, '../../renderer/src/styles.css'), 'utf8')
  const pdfClasses = new Set([...pdfCss.matchAll(/^\.([\w-]+)\s*[{,]/gm)].map((m) => m[1]))
  const appClasses = new Set([...appCss.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]))
  expect(pdfClasses.size).toBeGreaterThan(10)
  expect([...appClasses].filter((name) => pdfClasses.has(name))).toEqual([])
})
