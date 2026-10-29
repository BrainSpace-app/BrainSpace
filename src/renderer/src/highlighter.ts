import hljs from 'highlight.js'
import { languageOf } from './code'

// Detection only picks among common languages: with all of them it guesses wrong more often.
const DETECT = [
  'bash', 'c', 'cpp', 'csharp', 'css', 'go', 'haskell', 'java', 'javascript', 'json', 'kotlin', 'latex',
  'lua', 'makefile', 'markdown', 'matlab', 'php', 'python', 'r', 'ruby', 'rust', 'scala', 'sql', 'swift',
  'typescript', 'x86asm', 'xml', 'yaml'
]

/** Code as highlighted HTML (spans with hljs-* classes), and the language used. */
export function highlightCode(code: string, language: string): { html: string; language: string } {
  if (language && hljs.getLanguage(language)) {
    return { html: hljs.highlight(code, { language, ignoreIllegals: true }).value, language }
  }
  const auto = hljs.highlightAuto(code, DETECT)
  return { html: auto.value, language: auto.language ?? '' }
}

/** Highlights every code block of a card's (already sanitized) HTML. */
export function highlightHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const pre of doc.querySelectorAll('pre')) {
    const { html: highlighted, language } = highlightCode(pre.textContent ?? '', languageOf(pre))
    pre.innerHTML = `<code class="hljs">${highlighted}</code>`
    if (language) pre.setAttribute('data-language', language)
  }
  return doc.body.innerHTML
}
