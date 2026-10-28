import DOMPurify from 'dompurify'

/** Anki fields contain HTML. Keep text formatting without active or remote content. */
export function CardContent({ content, side }: { content: string; side: 'front' | 'back' }) {
  const html = DOMPurify.sanitize(content, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
      'ul', 'ol', 'li', 'sub', 'sup', 'ruby', 'rt', 'rp', 'pre', 'code', 'blockquote',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr'],
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false
  })
  return <div className={`face ${side}`} dangerouslySetInnerHTML={{ __html: html }} />
}
