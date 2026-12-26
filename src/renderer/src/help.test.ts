import { describe, expect, it } from 'vitest'
import { findHelp, menuShortcuts, parseTopic, renderHelp, searchHelp, slug, TOPICS } from './help'

const page = `# Studying

Before the sections.

## The study counts

New, Learning and Reviews.

\`\`\`
## not a heading in code
\`\`\`

## Deck options

Daily limits of a [[⇧⌘S]] deck.`

describe('help pages', () => {
  it('splits a page into its sections, ignoring code', () => {
    const topic = parseTopic('studying', page)
    expect(topic.title).toBe('Studying')
    expect(topic.intro).toBe('Before the sections.')
    expect(topic.sections.map((s) => s.id)).toEqual(['the-study-counts', 'deck-options'])
    expect(topic.sections[0].markdown).toContain('## not a heading in code')
  })

  it('makes anchors of headings', () => {
    expect(slug('Suspend, leeches, forget and undo')).toBe('suspend-leeches-forget-and-undo')
    expect(slug("A deck's own layout")).toBe('a-deck-s-own-layout')
  })

  it('finds sections by all of their words, title hits first', () => {
    const topics = [parseTopic('studying', page)]
    expect(searchHelp('daily limits', topics).map((h) => h.title)).toEqual(['Deck options'])
    expect(searchHelp('deck', topics)[0].title).toBe('Deck options')
    expect(searchHelp('nothing like this', topics)).toEqual([])
    expect(searchHelp('  ', topics)).toEqual([])
  })

  it('cuts a snippet at whole words', () => {
    const long = parseTopic('t', `# T\n\n## Long\n\n${'Anki packages show the plain fields instead of the templates. '.repeat(3)}Cloze deletions become gaps. ${'More words follow here after the hit. '.repeat(6)}`)
    const { snippet } = searchHelp('cloze', [long])[0]
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.endsWith('…')).toBe(true)
    // whole words only: the text around the dots is cut at spaces
    const words = new Set(long.markdown.split(/\s+/))
    expect(snippet.slice(1, -1).trim().split(' ').every((w) => words.has(w))).toBe(true)
    expect(snippet).toContain('Cloze deletions become gaps.')
  })

  it('shows keys in the form of the system', () => {
    expect(renderHelp('Press [[⇧⌘S]].', true)).toContain('<kbd>⇧⌘S</kbd>')
    expect(renderHelp('Press [[⇧⌘S]].', false)).toContain('<kbd>Ctrl+Shift+S</kbd>')
    expect(renderHelp('[[⌘↵]] [[⌘]]-click [[Space]]', false)).toContain('<kbd>Ctrl+Enter</kbd> <kbd>Ctrl</kbd>-click <kbd>Space</kbd>')
    expect(renderHelp('[[⌘]]] and [[⌘[]]', true)).toContain('<kbd>⌘]</kbd> and <kbd>⌘[</kbd>')
    // not in code
    expect(renderHelp('`[[x]]`', false)).toContain('<code>[[x]]</code>')
  })

  it('keeps links to other help pages in the app', () => {
    expect(renderHelp('[limits](help:studying#deck-options)', true)).toContain('data-help="studying#deck-options"')
    expect(renderHelp('[site](https://example.com)', true)).not.toContain('href')
  })

  it('shows the bundled screenshots in both themes and nothing for other images', () => {
    const html = renderHelp('![A "b" <c>](screenshots/home.webp)', true)
    expect(html).toMatch(/<img src="[^"]*home[^"]*" alt="A &quot;b&quot; &lt;c&gt;" loading="lazy" data-theme="light">/)
    expect(html).toMatch(/<img src="[^"]*home\.dark[^"]*" alt="A &quot;b&quot; &lt;c&gt;" loading="lazy" data-theme="dark">/)
    expect(renderHelp('![Gone](screenshots/nothing-like-this.webp)', true)).not.toContain('<img')
    expect(renderHelp('![Remote](https://example.com/a.png)', true)).not.toContain('<img')
  })

  it('does not search images', () => {
    const topics = [parseTopic('p', '# P\n\n## One\n\nBefore ![Some picture](screenshots/home.webp) after.')]
    expect(searchHelp('picture', topics)).toEqual([])
    expect(searchHelp('screenshots', topics)).toEqual([])
    expect(searchHelp('before', topics)[0].snippet).toBe('Before after.')
  })

  it('lists the menu shortcuts of each system', () => {
    const mac = menuShortcuts(true)
    const other = menuShortcuts(false)
    expect(renderHelp(mac, true)).toContain('<kbd>⌘?</kbd>')
    expect(renderHelp(other, false)).toContain('<kbd>F1</kbd>')
    expect(renderHelp(other, false)).toContain('<kbd>Ctrl+Shift+N</kbd>')
    // reloading is for development; the dialog mode is a plug-in now
    expect(mac).not.toContain('by Voice')
    expect(other).not.toContain('by Voice')
    expect(mac).not.toContain('Developer Tools')
  })
})

describe('the help in the repository', () => {
  it('has every page', () => {
    expect(TOPICS.map((t) => t.id)).toEqual(['getting-started', 'studying', 'decks', 'editor', 'card-types', 'notes', 'spaces', 'calendar', 'pdfs', 'card-graph', 'shortcuts', 'data', 'sync', 'shared-spaces', 'ai', 'plugins', 'troubleshooting', 'licenses'])
  })

  it('has the sections the app links to', () => {
    const sources = import.meta.glob<string>('./**/*.tsx', { query: '?raw', import: 'default', eager: true })
    const targets = Object.values(sources).flatMap((source) => [...source.matchAll(/<HelpLink to="([^"]+)"/g)].map((m) => m[1]))
    expect(targets.length).toBeGreaterThanOrEqual(6)
    for (const to of [...targets, ...TOPICS.flatMap((t) => [...t.markdown.matchAll(/\]\(help:([^)]+)\)/g)].map((m) => m[1]))]) {
      const found = findHelp(to)
      expect(found, to).toBeDefined()
      if (to.includes('#')) expect(found?.section, to).toBeDefined()
    }
  })

  it('only uses images that are bundled, with alt text and a dark version', () => {
    const images = TOPICS.flatMap((t) => [...t.markdown.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)])
    expect(images.length).toBeGreaterThanOrEqual(5)
    for (const [markdown, alt, href] of images) {
      expect(alt, markdown).not.toBe('')
      expect(href, markdown).toMatch(/^screenshots\/[^/.]+\.webp$/)
      expect(renderHelp(markdown, true), markdown).toContain('data-theme="dark"')
    }
  })

  it('lists the menu shortcuts', () => {
    expect(findHelp('shortcuts')?.topic.markdown).toContain('<!-- menu-shortcuts -->')
  })
})
