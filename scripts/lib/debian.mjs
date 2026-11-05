// The version of a .deb (https://www.debian.org/doc/debian-policy/ch-controlfields#version), apart from
// scripts/package.mjs so that the tests can import it.

const number = '(?:0|[1-9][0-9]*)'
const identifier = `(?:${number}|alpha|beta|rc)`
const supported = new RegExp(`^${number}\\.${number}\\.${number}(?:-${identifier}(?:\\.${identifier})*)?$`)

/**
 * The Debian version for a SemVer version, in the same order: `~` sorts before everything, even the end of the
 * version, so 0.1.0~beta.1 is older than 0.1.0, where 0.1.0-beta.1 would be newer.
 *
 * dpkg compares a flat string, SemVer one identifier at a time, so only some versions keep their order and the rest
 * are rejected instead of being released in the wrong order. A prerelease may hold only numbers without leading zeros
 * and the words alpha, beta and rc, separated by dots: of these words none starts with another (dpkg sorts a letter
 * before a dot, so alphabet would come before alpha.1), and a number comes before a word in both. Not supported:
 * - hyphens: Debian would read the last one as the start of a package revision, and with a dot instead beta-1 would
 *   become the same version as beta.1
 * - leading zeros, or digits joined to a word: dpkg reads 01 as 1 and beta as beta0
 * - build metadata: SemVer gives builds no order, and dpkg reads some different ones as equal (+1 and +01)
 */
export function debianVersion(version) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`not a SemVer version: ${version}`)
  }
  if (!supported.test(version)) {
    throw new Error(
      `no Debian version keeps the order of ${version}: use x.y.z or x.y.z-<prerelease>, where the prerelease is ` +
        'numbers without leading zeros and alpha, beta or rc, separated by dots (no other words, hyphens or +build)'
    )
  }
  return version.replace('-', '~')
}

/** Text as a multi-line field of a Debian control or copyright file: indented, with " ." for an empty line. */
export function debianText(text) {
  return text
    .trimEnd()
    .split('\n')
    .map((line) => (line.trim() ? ` ${line}` : ' .'))
    .join('\n')
}
