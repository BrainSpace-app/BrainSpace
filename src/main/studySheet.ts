// The study sheet's footer for browsers, which print it from the page's @page rule (see handlers.ts).

/**
 * `text` as a CSS string. Everything but letters, digits, spaces and a few safe signs becomes a CSS escape, so
 * quotes cannot end the string and `<` cannot end the <style> element it is in (deck names come from imports).
 */
export const cssString = (text: string): string =>
  `"${[...text].map((c) => (/^[\p{L}\p{N} .,·›:_-]$/u.test(c) ? c : `\\${c.codePointAt(0)!.toString(16)} `)).join('')}"`

/** The footer as Chromium printed it before, for browsers that support @page margin boxes. */
export const pageFooterCss = (text: string): string => {
  const quoted = cssString(text)
  const box = 'font: 6pt -apple-system, system-ui, sans-serif; color: #9b8fb5;'
  return `@page { @bottom-left { content: ${quoted}; ${box} } @bottom-right { content: counter(page) " / " counter(pages); ${box} } }`
}
