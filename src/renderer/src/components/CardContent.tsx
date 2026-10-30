import DOMPurify from 'dompurify'
import { useEffect, useMemo, useState } from 'react'
import { mediaUrl } from '../../../shared/api'
import { loadedHighlighter, loadHighlighter, normalizeCode } from '../code'
import { loadedMath, loadMath } from './MathView'

// Images refer to files in the media folder by name, like in Anki. Remote and data: URLs are dropped.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return
  const src = node.getAttribute('src')
  if (src && !/[:/\\]/.test(src)) node.setAttribute('src', mediaUrl(src))
  else node.removeAttribute('src')
})

/** A plain color: #hex, rgb()/rgba()/hsl()/hsla(), or a name. */
const COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/]+\)|[a-z]+)$/i

// Of inline styles, a block's alignment (set in the editor, or from Anki) and text and background colors are kept.
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName !== 'style') return
  const kept: string[] = []
  for (const declaration of data.attrValue.split(';')) {
    const [property, ...rest] = declaration.split(':')
    const name = property.trim().toLowerCase()
    const value = rest.join(':').trim()
    if (name === 'text-align' && /^(left|center|right|justify)$/i.test(value) && /^(P|LI|H3|H4|DIV|TD|TH)$/.test(node.nodeName))
      kept.push(`text-align: ${value.toLowerCase()}`)
    else if ((name === 'color' || name === 'background-color') && COLOR.test(value)) kept.push(`${name}: ${value}`)
  }
  if (kept.length) data.attrValue = kept.join('; ')
  else data.keepAttr = false
})

const hasMath = (html: string): boolean => /\\\(|\\\[/.test(html)

/** Anki fields contain HTML. Keep text formatting and images without active or remote content. */
const sanitize = (content: string): string =>
  DOMPurify.sanitize(content, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
      'ul', 'ol', 'li', 'sub', 'sup', 'ruby', 'rt', 'rp', 'pre', 'code', 'blockquote',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img',
      // headings, highlights, side notes, and a hint to fold open
      'h3', 'h4', 'mark', 'small', 'details', 'summary'],
    // data-language: the language of a code block (see code.ts)
    ALLOWED_ATTR: ['src', 'alt', 'width', 'height', 'data-language', 'style'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false
  })

/** Highlights code and typesets formulas, if the libraries for what the HTML contains are loaded. */
function renderNow(html: string, code: boolean, math: boolean): string | null {
  const highlighter = code ? loadedHighlighter() : null
  const mathjax = math ? loadedMath() : null
  if ((code && !highlighter) || (math && !mathjax)) return null
  let out = html
  if (highlighter) out = highlighter.highlightHtml(out)
  if (mathjax) out = mathjax.renderMath(out)
  return out
}

/**
 * Shows a field. Code blocks are highlighted with highlight.js and formulas in \( \) and \[ \]
 * typeset with MathJax. Each library loads on first use and the plain HTML shows until then;
 * after that, cards render in one go, so stepping through them does not flicker.
 */
export function CardContent({ content, side }: { content: string; side: 'front' | 'back' }) {
  const html = useMemo(() => sanitize(normalizeCode(content)), [content])
  const code = html.includes('<pre')
  const math = hasMath(html)
  // bumped when a library has finished loading, to render again
  const [loads, setLoaded] = useState(0)
  const shown = useMemo(() => (code || math ? renderNow(html, code, math) : html), [html, code, math, loads])

  useEffect(() => {
    if (shown !== null) return
    let live = true
    Promise.all([code && loadHighlighter(), math && loadMath()])
      .then(() => live && setLoaded((n) => n + 1))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [shown, code, math])

  return <div className={`face ${side}`} dangerouslySetInnerHTML={{ __html: shown ?? html }} />
}
