// Code blocks in card fields are stored as <pre data-language="cpp"><code>…</code></pre>; the
// language is optional and is detected when missing. Highlighting uses highlight.js, which is
// loaded only when a card shows code (see `loadHighlighter`).

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The languages offered when editing a code block; highlight.js knows many more, e.g. from imports. */
export const LANGUAGES: [id: string, label: string][] = [
  ['', 'Detect automatically'],
  ['bash', 'Shell (Bash)'],
  ['c', 'C'],
  ['cpp', 'C++ / CUDA'],
  ['csharp', 'C#'],
  ['css', 'CSS'],
  ['go', 'Go'],
  ['haskell', 'Haskell'],
  ['xml', 'HTML / XML'],
  ['java', 'Java'],
  ['javascript', 'JavaScript'],
  ['json', 'JSON'],
  ['kotlin', 'Kotlin'],
  ['latex', 'LaTeX'],
  ['lua', 'Lua'],
  ['markdown', 'Markdown'],
  ['matlab', 'MATLAB'],
  ['php', 'PHP'],
  ['plaintext', 'Plain text'],
  ['prolog', 'Prolog'],
  ['python', 'Python'],
  ['r', 'R'],
  ['ruby', 'Ruby'],
  ['rust', 'Rust'],
  ['scala', 'Scala'],
  ['sql', 'SQL'],
  ['swift', 'Swift'],
  ['typescript', 'TypeScript'],
  ['verilog', 'Verilog'],
  ['vhdl', 'VHDL'],
  ['x86asm', 'Assembly (x86)'],
  ['yaml', 'YAML']
]

export const codeBlockHtml = (code: string, language: string): string =>
  `<pre${language ? ` data-language="${language}"` : ''}><code>${escapeHtml(code)}</code></pre>`

/** The language a code block was marked with: data-language, or a "language-x" class as Markdown writes it. */
export function languageOf(pre: Element): string {
  const marked = pre.getAttribute('data-language') ?? pre.querySelector('code')?.getAttribute('data-language')
  if (marked) return marked
  const cls = `${pre.className} ${pre.querySelector('code')?.className ?? ''}`.match(/(?:language|lang)-([\w+#-]+)/)
  return cls?.[1] ?? ''
}

/**
 * Brings code from Anki into the plain form above. Anki's syntax highlighting add-on stores a table
 * with a column of line numbers next to the code (Pygments output), often wrapped in <pre><code><center>.
 */
export function normalizeCode(html: string): string {
  if (!/highlighttable|class="highlight"|language-/.test(html)) return html
  // DOMParser documents are inert: nothing runs and nothing loads
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const table of [...doc.querySelectorAll('table.highlighttable')]) {
    const cell = table.querySelector('td.code') ?? table.querySelector('td:last-child')
    const code = (cell?.querySelector('pre') ?? cell)?.textContent ?? ''
    // replace the wrappers too, if they hold nothing but this table
    let outer: Element = table
    while (
      outer.parentElement &&
      ['PRE', 'CODE', 'CENTER', 'DIV'].includes(outer.parentElement.tagName) &&
      outer.parentElement !== doc.body &&
      outer.parentElement.textContent?.trim() === outer.textContent?.trim()
    )
      outer = outer.parentElement
    outer.outerHTML = codeBlockHtml(code.replace(/\n$/, ''), '')
  }
  for (const pre of [...doc.querySelectorAll('div.highlight > pre, pre')]) {
    if (pre.querySelector('pre')) continue
    const language = languageOf(pre)
    const block = pre.parentElement?.matches('div.highlight') ? pre.parentElement : pre
    block.outerHTML = codeBlockHtml((pre.textContent ?? '').replace(/\n$/, ''), language)
  }
  return doc.body.innerHTML
}

type Highlighter = typeof import('./highlighter')
let loading: Promise<Highlighter> | null = null
let loaded: Highlighter | null = null

/** highlight.js once it has loaded, to highlight right away instead of waiting a frame. */
export const loadedHighlighter = (): Highlighter | null => loaded

/** highlight.js with all its languages; loaded on first use. */
export function loadHighlighter(): Promise<Highlighter> {
  loading ??= import('./highlighter').then((m) => (loaded = m)).catch((e) => {
    loading = null
    console.error('Could not load highlight.js', e)
    throw e
  })
  return loading
}
