import { useEffect, useState } from 'react'

type MathModule = typeof import('../math')
let loading: Promise<MathModule> | null = null
let loaded: MathModule | null = null

/** MathJax once it has loaded, to typeset right away instead of waiting a frame. */
export const loadedMath = (): MathModule | null => loaded

/** MathJax is large, so it is loaded the first time a formula is shown. */
export function loadMath(): Promise<MathModule> {
  loading ??= import('../math').then((m) => (loaded = m)).catch((e) => {
    loading = null
    console.error('Could not load MathJax', e)
    throw e
  })
  return loading
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Field text for a formula, with Anki's delimiters. */
export const mathText = (tex: string, display: boolean): string => (display ? `\\[${tex}\\]` : `\\(${tex}\\)`)

/** One formula, typeset with MathJax. Shows the TeX until MathJax has loaded. */
export function MathView({ tex, display }: { tex: string; display: boolean }) {
  const [html, setHtml] = useState<{ for: string; html: string } | null>(null)
  const source = escapeHtml(mathText(tex, display))

  useEffect(() => {
    let live = true
    loadMath()
      .then(({ renderMath }) => live && setHtml({ for: source, html: renderMath(source) }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [source])

  if (!tex.trim()) return <span className="math-empty">empty formula</span>
  if (html?.for !== source) return <code className="math-source">{mathText(tex, display)}</code>
  return <span dangerouslySetInnerHTML={{ __html: html.html }} />
}
