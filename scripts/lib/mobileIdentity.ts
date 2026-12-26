const LARGEST_MAJOR = 20
const LARGEST_MINOR_OR_PATCH = 999
const LARGEST_PRERELEASE_NUMBER = 29
const STABLE_RANK = 99
const PRERELEASE_RANKS: Record<string, number> = { alpha: 0, beta: 30, rc: 60 }

const SUPPORTED_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)(?:\.([1-9]\d*))?)?$/

const idSegment = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '')

export function mobileAppId(repository: string): string {
  const segments = repository.split('/').map(idSegment)
  if (segments.length !== 2 || !segments.every((segment) => /^[a-z]/.test(segment))) {
    throw new Error(`no app ID can be made from the repository ${repository}`)
  }
  return ['io.github', ...segments].join('.')
}

export function androidVersionCode(version: string): number {
  const match = SUPPORTED_VERSION.exec(version)
  if (!match) {
    throw new Error(`no Android version code for ${version}: use x.y.z or x.y.z-<alpha|beta|rc>.<number from 1>`)
  }
  const [major, minor, patch] = match.slice(1, 4).map(Number)
  const prereleaseNumber = Number(match[5] ?? 0)
  if (
    major > LARGEST_MAJOR ||
    minor > LARGEST_MINOR_OR_PATCH ||
    patch > LARGEST_MINOR_OR_PATCH ||
    prereleaseNumber > LARGEST_PRERELEASE_NUMBER
  ) {
    throw new Error(`no Android version code for ${version}: a number in it is too large`)
  }
  const rank = match[4] ? PRERELEASE_RANKS[match[4]] + prereleaseNumber : STABLE_RANK
  return major * 100_000_000 + minor * 100_000 + patch * 100 + rank
}

export function androidIdentityProperties(repository: string, version: string): string {
  return [
    `applicationId=${mobileAppId(repository)}`,
    `versionCode=${androidVersionCode(version)}`,
    `versionName=${version}`,
    ''
  ].join('\n')
}
