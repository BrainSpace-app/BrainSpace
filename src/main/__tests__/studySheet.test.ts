import { describe, expect, it } from 'vitest'
import { cssString, pageFooterCss } from '../studySheet'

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
