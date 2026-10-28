import DOMPurify from 'dompurify'
import { useEffect, useMemo, useState } from 'react'
import { mediaUrl } from '../../../shared/api'
import { loadMath } from './MathView'

// Images refer to files in the media folder by name, like in Anki. Remote and data: URLs are dropped.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return
  const src = node.getAttribute('src')
  if (src && !/[:/\\]/.test(src)) node.setAttribute('src', mediaUrl(src))
  else node.removeAttribute('src')
})

const hasMath = (html: string): boolean => /\\\(|\\\[/.test(html)

/** Anki fields contain HTML. Keep text formatting and images without active or remote content. */
const sanitize = (content: string): string =>
  DOMPurify.sanitize(content, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
      'ul', 'ol', 'li', 'sub', 'sup', 'ruby', 'rt', 'rp', 'pre', 'code', 'blockquote',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img'],
    ALLOWED_ATTR: ['src', 'alt', 'width', 'height'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false
  })

/** Shows a field; formulas in \( \) and \[ \] are typeset with MathJax, which loads on first use. */
export function CardContent({ content, side }: { content: string; side: 'front' | 'back' }) {
  const html = useMemo(() => sanitize(content), [content])
  const [math, setMath] = useState<{ from: string; html: string } | null>(null)

  useEffect(() => {
    if (!hasMath(html)) return
    let live = true
    loadMath()
      .then(({ renderMath }) => {
        if (live) setMath({ from: html, html: renderMath(html) })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [html])

  const shown = math?.from === html ? math.html : html
  return <div className={`face ${side}`} dangerouslySetInnerHTML={{ __html: shown }} />
}
