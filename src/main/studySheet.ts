// Printing the study sheet (see handlers.ts): its footer for browsers, which print it from the page's @page
// rule, and the Chromium browsers that make PDFs on Windows and Linux.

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

/** Browsers that print a page into a PDF headless (Chromium's --print-to-pdf), by system, most likely first. */
export function chromiumCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  const own = env.BRAINSPACE_CHROMIUM ? [env.BRAINSPACE_CHROMIUM] : []
  if (platform === 'win32') {
    const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter((r): r is string => !!r)
    return [
      ...own,
      // Edge comes with every Windows 10 and 11
      ...roots.map((r) => `${r}\\Microsoft\\Edge\\Application\\msedge.exe`),
      ...roots.map((r) => `${r}\\Google\\Chrome\\Application\\chrome.exe`)
    ]
  }
  if (platform === 'linux') {
    const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser']
    const dirs = (env.PATH ?? '/usr/bin:/usr/local/bin').split(':').filter(Boolean)
    return [...own, ...dirs.flatMap((dir) => names.map((name) => `${dir}/${name}`)), '/snap/bin/chromium']
  }
  return own
}

/**
 * The arguments that make a Chromium browser print `pageUrl` into `pdf`. Its own profile in `profile`, so a
 * browser that is open already does not take the job over; no header and footer of its own (the page's @page rule
 * has the footer, see `pageFooterCss`).
 */
export const chromiumPdfArgs = (pageUrl: string, pdf: string, profile: string): string[] => [
  '--headless',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  `--user-data-dir=${profile}`,
  '--no-pdf-header-footer',
  '--run-all-compositor-stages-before-draw',
  `--print-to-pdf=${pdf}`,
  pageUrl
]

/**
 * The page without the marks the macOS helper uses to find each topic's page (data-page-mark, PrintDialog.tsx): where
 * it is not used (Edge, Chrome, a browser), they would otherwise be text in the PDF.
 */
export const withoutPageMarks = (html: string): string => html.replace(/(<span\b[^>]*\bdata-page-mark\b[^>]*>)[^<]*(<\/span>)/g, '$1$2')
