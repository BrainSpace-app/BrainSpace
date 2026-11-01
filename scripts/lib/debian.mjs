// The version of a .deb (https://www.debian.org/doc/debian-policy/ch-controlfields#version), apart from
// scripts/package.mjs so that the tests can import it.

/**
 * The Debian version for a SemVer version, in the same order: `~` sorts before everything, even the end of the
 * version, so 0.1.0~beta.1 is older than 0.1.0, where 0.1.0-beta.1 would be newer. No hyphen may remain, as Debian
 * would read the last one as the start of a package revision; those inside the identifiers become dots. Build
 * metadata stays after its `+`, which lets apt upgrade from one build to the next.
 */
export function debianVersion(version) {
  const match = /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(version)
  if (!match) throw new Error(`not a SemVer version: ${version}`)
  const [, release, prerelease, build] = match
  const dotted = (identifiers) => identifiers.replaceAll('-', '.')
  return `${release}${prerelease ? `~${dotted(prerelease)}` : ''}${build ? `+${dotted(build)}` : ''}`
}
