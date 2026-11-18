import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// The macOS PDF helper (native/pdf/main.swift) with the study sheet's print styles: the table of contents gets the
// page each topic starts on. Runs only on macOS once the helper is built (node native/build.mjs).
const helper = join(__dirname, '../../../build/pdf/brainspace-pdf')
const css = readFileSync(join(__dirname, '../../renderer/src/print.css'), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'brainspace-pdf-test-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A sheet whose topics start at the top of a page: where a mark next to the heading can spill onto the page before. */
function sheet(design: string, topics: number): string {
  const mark = (i: number) => `BSTOPIC${i}X`
  const cover = `<section class="print-cover"><h1>Deck</h1><ol class="cover-topics">${Array.from({ length: topics }, (_, i) => `<li><span>Topic ${i}</span><span class="topic-page" data-page-of="${mark(i)}"></span></li>`).join('')}</ol></section>`
  const body = Array.from(
    { length: topics },
    (_, i) =>
      `<section class="print-topic" style="break-before: page"><header class="topic-head"><span class="page-mark" data-page-mark="">${mark(i)}</span><div><h2>Topic ${i}</h2></div></header><p>Card</p></section>`
  ).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css} .print-sheet { display: block !important }</style></head><body><div class="print-sheet design-${design}">${cover}${body}</div></body></html>`
}

describe.skipIf(process.platform !== 'darwin' || !existsSync(helper))('PDF helper: page numbers', () => {
  for (const design of ['playful', 'clean', 'notebook', 'classic'])
    it(`finds the page each topic starts on (${design})`, () => {
      const page = join(dir, `${design}.html`)
      writeFileSync(page, sheet(design, 3))
      const out = execFileSync(helper, [page, join(dir, `${design}.pdf`), 'footer'], { encoding: 'utf8', timeout: 60_000 })
      const pages = JSON.parse(/^pages (.*)$/m.exec(out)![1]) as Record<string, number>
      // the cover is page 1, each topic starts a page of its own
      expect(pages).toEqual({ BSTOPIC0X: 2, BSTOPIC1X: 3, BSTOPIC2X: 4 })
    })
})
