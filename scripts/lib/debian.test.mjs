import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { debianText, debianVersion } from './debian.mjs'

// oldest first, as SemVer orders them
const ordered = [
  '0.9.9',
  '1.0.0-0',
  '1.0.0-1',
  '1.0.0-1.1',
  '1.0.0-1.alpha',
  '1.0.0-2',
  '1.0.0-10',
  '1.0.0-alpha',
  '1.0.0-alpha.0',
  '1.0.0-alpha.1',
  '1.0.0-alpha.1.1',
  '1.0.0-alpha.2',
  '1.0.0-alpha.10',
  '1.0.0-alpha.alpha',
  '1.0.0-alpha.beta',
  '1.0.0-alpha.beta.1',
  '1.0.0-alpha.rc',
  '1.0.0-beta',
  '1.0.0-beta.2',
  '1.0.0-beta.11',
  '1.0.0-rc',
  '1.0.0-rc.1',
  '1.0.0-rc.2',
  '1.0.0',
  '1.0.1-rc.1',
  '1.0.1',
  '1.0.10-alpha',
  '1.0.10',
  '1.10.0'
]
const pairs = ordered.flatMap((older, i) => ordered.slice(i + 1).map((newer) => [older, newer]))
const hasDpkg = spawnSync('dpkg', ['--version']).status === 0
const unsupported = 'no Debian version keeps the order'

describe('debianVersion', () => {
  it.each([
    ['0.1.0', '0.1.0'],
    ['0.1.0-beta.1', '0.1.0~beta.1'],
    ['1.0.0-rc.1', '1.0.0~rc.1'],
    ['1.0.0-1', '1.0.0~1']
  ])('%s becomes %s', (semver, debian) => {
    expect(debianVersion(semver)).toBe(debian)
  })

  it.each(ordered)('%s stays a Debian version without a revision', (semver) => {
    expect(debianVersion(semver)).toMatch(/^\d[0-9A-Za-z.+~]*$/)
  })

  // Debian's own comparison; the function runs the same everywhere, so the Linux jobs are enough
  it.skipIf(!hasDpkg).each(pairs)('dpkg sorts %s before %s', (older, newer) => {
    const { status } = spawnSync('dpkg', ['--compare-versions', debianVersion(older), 'lt', debianVersion(newer)])
    expect(status).toBe(0)
  })

  it('gives every version its own Debian version', () => {
    expect(new Set(ordered.map(debianVersion)).size).toBe(ordered.length)
  })

  it.each(['', '1.0', 'v1.0.0', '1.0.0-', '1.0.0+', '1.0.0-beta_1', '1.0.0+a+b'])('rejects %j', (version) => {
    expect(() => debianVersion(version)).toThrow('not a SemVer version')
  })

  // would alias another version or sort wrongly in dpkg; the empty identifiers and leading zeros are not valid SemVer
  // either, but only the stricter pattern catches them
  it.each([
    '1.0.0-beta-1', // was the same as beta.1
    '1.0.0-rc-1',
    '1.0.0-rc1', // dpkg: before rc.1, SemVer: after
    '1.0.0-beta0', // dpkg: the same as beta
    '1.0.0-alphabet', // dpkg: before alpha.1, SemVer: after
    '1.0.0-RC.1',
    '1.0.0-Beta',
    '1.0.0-alpha..1',
    '1.0.0-alpha.',
    '1.0.0-rc.01', // dpkg: the same as rc.1
    '01.0.0',
    '1.0.0+1', // dpkg: the same as +01
    '1.0.0+build.5',
    '1.0.0-rc.1+build.5'
  ])('rejects %s, which has no Debian version in order', (version) => {
    expect(() => debianVersion(version)).toThrow(unsupported)
  })

  // pnpm test comes before the build in CI, on every system: a release version without a .deb fails here
  it('supports the version in package.json', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    expect(() => debianVersion(version)).not.toThrow()
  })
})

describe('debianText', () => {
  it('indents every line and marks empty ones, keeping further indentation', () => {
    expect(debianText('one\n\n   two\n')).toBe(' one\n .\n    two')
  })
})
