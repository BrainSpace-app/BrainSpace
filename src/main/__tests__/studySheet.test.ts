import { describe, expect, it } from 'vitest'
import { chromiumCandidates, chromiumPdfArgs, cssString, pageFooterCss, withoutPageMarks } from '../studySheet'

describe('study sheet footer', () => {
  it('keeps plain deck paths readable', () => {
    expect(cssString('BrainSpace · Semester 1 › Analysis')).toBe('"BrainSpace · Semester 1 › Analysis"')
  })

  it('cannot end the CSS string or the style element', () => {
    const css = pageFooterCss('BrainSpace · </style><script>alert(1)</script>"; } body { color: red')
    expect(css).not.toMatch(/[<>]/)
    expect(css).not.toContain('</')
    // the only quotes are the ones around the two strings (the footer, and " / ")
    expect(css.match(/"/g)).toHaveLength(4)
    expect(css).toContain('\\3c \\2f style\\3e ')
  })
})

describe('Chromium for PDFs', () => {
  it('takes Edge first on Windows, after an own choice', () => {
    const list = chromiumCandidates('win32', { ProgramFiles: 'C:\\Program Files', BRAINSPACE_CHROMIUM: 'D:\\chrome.exe' })
    expect(list[0]).toBe('D:\\chrome.exe')
    expect(list[1]).toBe('C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe')
  })

  it('looks through PATH on Linux', () => {
    expect(chromiumCandidates('linux', { PATH: '/usr/bin' })).toContain('/usr/bin/chromium')
  })

  it('prints with its own profile and without its own footer', () => {
    const args = chromiumPdfArgs('file:///tmp/sheet.html', '/tmp/a.pdf', '/tmp/profile')
    expect(args).toContain('--user-data-dir=/tmp/profile')
    expect(args).toContain('--no-pdf-header-footer')
    expect(args.at(-1)).toBe('file:///tmp/sheet.html')
  })
})

describe('withoutPageMarks', () => {
  it('empties the marks that only the macOS helper reads, and keeps the rest', () => {
    const html = '<header><span class="page-mark" data-page-mark="" aria-hidden="true">BSTOPIC12X</span><h2>Numeri</h2></header>'
    expect(withoutPageMarks(html)).toBe('<header><span class="page-mark" data-page-mark="" aria-hidden="true"></span><h2>Numeri</h2></header>')
    expect(withoutPageMarks('<span data-page-of="BSTOPIC12X"></span>')).toBe('<span data-page-of="BSTOPIC12X"></span>')
  })
})
