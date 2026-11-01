import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { debianVersion } from './debian.mjs'

// oldest first, as SemVer orders them
const ordered = [
  '0.9.9',
  '1.0.0-1',
  '1.0.0-alpha',
  '1.0.0-alpha.1',
  '1.0.0-alpha.beta',
  '1.0.0-beta',
  '1.0.0-beta.2',
  '1.0.0-beta.11',
  '1.0.0-rc-1',
  '1.0.0-rc.2',
  '1.0.0',
  '1.0.1-rc.1',
  '1.0.1',
  '1.10.0'
]
const pairs = ordered.slice(1).map((newer, i) => [ordered[i], newer])
const hasDpkg = spawnSync('dpkg', ['--version']).status === 0

describe('debianVersion', () => {
  it.each([
    ['0.1.0', '0.1.0'],
    ['0.1.0-beta.1', '0.1.0~beta.1'],
    ['1.0.0-rc-1', '1.0.0~rc.1'],
    ['1.0.0-a-b-c', '1.0.0~a.b.c'],
    ['1.0.0+build.5', '1.0.0+build.5'],
    ['1.0.0+build-5', '1.0.0+build.5'],
    ['1.0.0-rc.1+build-5', '1.0.0~rc.1+build.5']
  ])('%s becomes %s', (semver, debian) => {
    expect(debianVersion(semver)).toBe(debian)
  })

  it.each(ordered)('%s stays a Debian version without a revision', (semver) => {
    expect(debianVersion(semver)).toMatch(/^\d[0-9A-Za-z.+~]*$/)
  })

  // Debian's own comparison; the function runs the same everywhere, so the Linux jobs are enough
  it.skipIf(!hasDpkg).each([...pairs, ['1.0.0-rc.1+build.5', '1.0.0']])('dpkg sorts %s before %s', (older, newer) => {
    const { status } = spawnSync('dpkg', ['--compare-versions', debianVersion(older), 'lt', debianVersion(newer)])
    expect(status).toBe(0)
  })

  it.each(['', '1.0', 'v1.0.0', '1.0.0-', '1.0.0+', '1.0.0-beta_1', '1.0.0+a+b'])('rejects %j', (version) => {
    expect(() => debianVersion(version)).toThrow('not a SemVer version')
  })
})
