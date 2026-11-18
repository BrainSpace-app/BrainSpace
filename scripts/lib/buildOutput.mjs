// What `electrobun build` prints, without the noise of the tools it runs. Used by scripts/build.mjs.
//
// - actool, which builds the macOS icon from resources/BrainSpace.icon, prints its result as a whole plist each
//   time Electrobun runs it (twice in a release build). It reports only the files it wrote and looks like an error.
// - hdiutil warns that `hdiutil create` is deprecated whenever Electrobun makes the .dmg.
//
// Everything else passes through as it is, also errors from actool: those do not come as compilation results.

const ACTOOL_RESULT = 'com.apple.actool.compilation-results'
const HDIUTIL_DEPRECATED = /^hdiutil: WARNING: .*deprecated/

/**
 * A filter for one output stream: `push` takes the output as it comes, in pieces, and returns what to print;
 * `end` returns what is left. Works on whole lines, so a line split between two pieces is held back until it ends.
 */
export function outputFilter() {
  let partial = ''
  /** The lines of a plist being read, or null outside one. */
  let plist = null

  const line = (text) => {
    if (plist) {
      plist.push(text)
      if (!text.trimEnd().endsWith('</plist>')) return ''
      const block = plist.join('')
      plist = null
      return block.includes(ACTOOL_RESULT) ? '' : block
    }
    if (text.startsWith('<?xml')) {
      plist = [text]
      return ''
    }
    return HDIUTIL_DEPRECATED.test(text) ? '' : text
  }

  return {
    push(chunk) {
      const lines = (partial + chunk).split(/(?<=\n)/)
      partial = lines.at(-1).endsWith('\n') ? '' : lines.pop()
      return lines.map(line).join('')
    },
    end() {
      const rest = partial ? line(partial) : ''
      partial = ''
      // an unfinished plist was not an actool result after all
      const unfinished = plist ? plist.join('') : ''
      plist = null
      return rest + unfinished
    }
  }
}
