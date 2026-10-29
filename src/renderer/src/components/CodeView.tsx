import { useEffect, useState } from 'react'
import { loadHighlighter } from '../code'

/** A highlighted code block; until highlight.js has loaded, the plain code shows. */
export function CodeView({ code, language }: { code: string; language: string }) {
  const [html, setHtml] = useState<{ for: string; html: string; language: string } | null>(null)
  const source = `${language}\n${code}`

  useEffect(() => {
    let live = true
    loadHighlighter()
      .then(({ highlightCode }) => {
        const out = highlightCode(code, language)
        if (live) setHtml({ for: source, ...out })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [source, code, language])

  const ready = html?.for === source
  return (
    <pre className="code-view" data-language={ready ? html.language : language}>
      {ready ? <code className="hljs" dangerouslySetInnerHTML={{ __html: html.html }} /> : <code>{code}</code>}
    </pre>
  )
}
