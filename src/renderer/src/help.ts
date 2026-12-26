import { Marked, type Tokens } from 'marked'
import { acceleratorLabel, MENU_LABELS, SHORTCUTS, shortcutFor } from '../../shared/shortcuts'

// The help pages: Markdown files in docs/help, bundled into the app so that they work offline.

/** The pages in the order of the help's contents. */
const ORDER = ['getting-started', 'studying', 'decks', 'editor', 'card-types', 'notes', 'spaces', 'calendar', 'pdfs', 'card-graph', 'shortcuts', 'data', 'sync', 'shared-spaces', 'ai', 'plugins', 'troubleshooting', 'licenses']

const files = import.meta.glob<string>('../../../docs/help/*.md', { query: '?raw', import: 'default', eager: true })

// the app's screenshots in docs/help/screenshots, each also as <name>.dark.webp; bundled too, so they need no network
const screenshots = import.meta.glob<string>('../../../docs/help/screenshots/*.webp', { query: '?url', import: 'default', eager: true })

/** The bundled URL of an image in a page, by its file name; undefined if it is not one of the screenshots. */
const screenshotUrl = (href: string): string | undefined => screenshots[`../../../docs/help/screenshots/${href.split('/').pop()}`]

export interface HelpSection {
  /** The heading's slug, the anchor in links such as `studying#deck-options`. */
  id: string
  title: string
  markdown: string
}

export interface HelpTopic {
  /** The file name without .md. */
  id: string
  title: string
  /** The whole page. */
  markdown: string
  /** What comes before the first section. */
  intro: string
  sections: HelpSection[]
}

/** "Suspend, leeches, forget and undo" → "suspend-leeches-forget-and-undo". */
export const slug = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** Splits a page into its title (#), the text before the first ## heading and the ## sections. */
export function parseTopic(id: string, markdown: string): HelpTopic {
  const topic: HelpTopic = { id, title: id, markdown, intro: '', sections: [] }
  const intro: string[] = []
  let current: string[] = intro
  let fenced = false
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced
    if (!fenced && line.startsWith('# ')) {
      topic.title = line.slice(2).trim()
      continue
    }
    if (!fenced && line.startsWith('## ')) {
      const title = line.slice(3).trim()
      current = []
      topic.sections.push({ id: slug(title), title, markdown: '' })
    }
    current.push(line)
    if (current !== intro) topic.sections.at(-1)!.markdown = current.join('\n')
  }
  topic.intro = intro.join('\n').trim()
  return topic
}

export const TOPICS: HelpTopic[] = ORDER.flatMap((id) => {
  const markdown = files[`../../../docs/help/${id}.md`]
  return markdown === undefined ? [] : [parseTopic(id, markdown)]
})

/** A link target such as "studying#deck-options", or "studying" for the whole page. */
export function findHelp(to: string): { topic: HelpTopic; section?: HelpSection } | undefined {
  const [id, anchor] = to.split('#')
  const topic = TOPICS.find((t) => t.id === id)
  if (!topic) return undefined
  return { topic, section: anchor ? topic.sections.find((s) => s.id === anchor) : undefined }
}

/** The menu's shortcuts as a Markdown table, from the menu's own definitions. */
export function menuShortcuts(mac: boolean): string {
  const rows = (Object.keys(SHORTCUTS) as (keyof typeof SHORTCUTS)[])
    // reloading and the developer tools are only in development builds
    .filter((action) => action !== 'reload' && action !== 'devTools')
    .map((action) => `| [[${shortcutFor(action, mac)}]] | ${MENU_LABELS[action].replace('…', '')} |`)
  return ['| Shortcut | What it does |', '| --- | --- |', ...rows].join('\n')
}

/** A key as written in the help, [[⇧⌘N]] or [[CommandOrControl+Shift+N]], in the form of this system. */
export function keyLabel(written: string, mac: boolean): string {
  if (written.includes('CommandOrControl') || /^F\d+$/.test(written)) return acceleratorLabel(written, mac)
  if (mac) return written
  // ⇧⌘S → Ctrl+Shift+S, in the order of the menu's shortcuts; a lone ⌘ (⌘-click) → Ctrl
  const mods = /^[⌥⇧⌘]*/.exec(written)![0]
  const key = written.slice(mods.length).replace('↵', 'Enter')
  return [mods.includes('⌘') && 'Ctrl', mods.includes('⇧') && 'Shift', mods.includes('⌥') && 'Alt', key].filter(Boolean).join('+')
}

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const markedFor = (mac: boolean): Marked =>
  new Marked({
    extensions: [
      {
        name: 'kbd',
        level: 'inline',
        start: (src) => src.indexOf('[['),
        tokenizer: (src) => {
          // the key may be ] itself: [[⌘]]] is ⌘]
          const match = /^\[\[([^\n]+?)\]\](?!\])/.exec(src)
          return match ? { type: 'kbd', raw: match[0], text: match[1] } : undefined
        },
        renderer: (token) => `<kbd>${escape(keyLabel(token.text as string, mac))}</kbd>`
      }
    ],
    renderer: {
      heading({ tokens, depth }: Tokens.Heading) {
        const text = this.parser.parseInline(tokens)
        const id = slug(tokens.map((t) => t.raw).join(''))
        return `<h${depth} id="help-${id}">${text}</h${depth}>\n`
      },
      // links to other help pages are followed in the app (data-help); the rest would leave it
      link({ href, tokens }: Tokens.Link) {
        const text = this.parser.parseInline(tokens)
        if (href.startsWith('help:')) return `<a href="#" data-help="${escape(href.slice(5))}">${text}</a>`
        return `<span class="help-url">${text}</span>`
      },
      // a screenshot in light and, if there is one, in dark; the help's styles show the one of the app's theme
      image({ href, text }: Tokens.Image) {
        const url = screenshotUrl(href)
        if (!url) return ''
        const dark = screenshotUrl(href.replace(/\.webp$/, '.dark.webp'))
        const img = (src: string, theme?: string): string =>
          `<img src="${escape(src)}" alt="${escape(text)}" loading="lazy"${theme ? ` data-theme="${theme}"` : ''}>`
        return dark ? img(url, 'light') + img(dark, 'dark') : img(url)
      }
    }
  })

const parsers = new Map<boolean, Marked>()

/** A help page or section as HTML, with the keys of this system. The Markdown is the app's own. */
export function renderHelp(markdown: string, mac: boolean): string {
  let marked = parsers.get(mac)
  if (!marked) parsers.set(mac, (marked = markedFor(mac)))
  return marked.parse(markdown.replace('<!-- menu-shortcuts -->', menuShortcuts(mac)), { async: false })
}

export interface HelpHit {
  topic: HelpTopic
  section?: HelpSection
  title: string
  /** Text around the first word found. */
  snippet: string
}

/** Markdown without its marks, for searching and snippets. */
const plain = (markdown: string): string =>
  markdown
    .replace(/<!--.*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\n]+?)\]\](?!\])/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** About 160 characters of `text` around `at`, cut at whole words. */
function snippetAround(text: string, at: number): string {
  let start = Math.max(0, at - 40)
  if (start > 0) start = text.indexOf(' ', start) + 1 || start
  let end = Math.min(text.length, start + 160)
  if (end < text.length) end = text.lastIndexOf(' ', end) > start ? text.lastIndexOf(' ', end) : end
  return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '')
}

/** The sections that contain all words of the query, the ones with the words in their title first. */
export function searchHelp(query: string, topics: HelpTopic[] = TOPICS): HelpHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const hits: (HelpHit & { score: number })[] = []
  for (const topic of topics) {
    // hundreds of license texts would answer almost any search
    if (topic.id === 'licenses') continue
    const parts = [{ section: undefined, title: topic.title, markdown: topic.intro }, ...topic.sections.map((s) => ({ section: s, title: s.title, markdown: s.markdown }))]
    for (const { section, title, markdown } of parts) {
      // without the section's own heading, which is its title
      const text = plain(markdown.replace(/^## .*\n/, ''))
      const haystack = `${topic.title} ${title} ${text}`.toLowerCase()
      if (!words.every((w) => haystack.includes(w))) continue
      const inTitle = words.filter((w) => `${topic.title} ${title}`.toLowerCase().includes(w)).length
      const found = words.map((w) => text.toLowerCase().indexOf(w)).filter((i) => i >= 0)
      const snippet = snippetAround(text, found.length ? Math.min(...found) : 0)
      hits.push({ topic, section, title: section ? title : topic.title, snippet, score: inTitle })
    }
  }
  return hits.sort((a, b) => b.score - a.score).map(({ score: _, ...hit }) => hit)
}
