import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const html = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'index.html'), 'utf8')
const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? ''
const directive = (name: string): string[] => {
  const line = policy.split(';').map((d) => d.trim().split(/\s+/)).find(([n]) => n === name)
  return line?.slice(1) ?? []
}

describe('the window’s content security policy', () => {
  it('has a policy', () => {
    expect(policy).toContain("default-src 'self'")
  })

  // a plug-in's module and styles are loaded from memory (blob: and an inline style), so no port is named:
  // a script served by another program on this computer is refused (docs/development.md, Plug-ins)
  it.each(['script-src', 'style-src'])('lets %s name no host and no port', (name) => {
    const sources = directive(name)
    expect(sources.length).toBeGreaterThan(0)
    for (const source of sources) {
      expect(source).not.toMatch(/127\.0\.0\.1|localhost|\*|^https?:|^wss?:/)
    }
  })

  it('lets scripts come from the window’s own files and from blob: URLs', () => {
    expect(directive('script-src')).toEqual(["'self'", 'blob:'])
  })

  it('frames encrypted pages and the local video player, and nothing else', () => {
    expect(directive('frame-src')).toEqual(['https:', 'http://127.0.0.1:*', 'http://localhost:*'])
  })
})
