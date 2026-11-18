import { describe, expect, it } from 'vitest'
import { compareVersions, declaresSecurityFix, parseVersion, updateLevel } from './version'

describe('parseVersion', () => {
  it('reads release tags with and without the v', () => {
    expect(parseVersion('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: false })
    expect(parseVersion('0.1.0-beta.1')).toEqual({ major: 0, minor: 1, patch: 0, prerelease: true })
  })

  it('rejects what is not a version', () => {
    expect(parseVersion('latest')).toBeNull()
    expect(parseVersion('1.2')).toBeNull()
    expect(parseVersion('')).toBeNull()
  })
})

describe('compareVersions', () => {
  const compare = (a: string, b: string): number => compareVersions(parseVersion(a)!, parseVersion(b)!)

  it('orders by major, minor and patch numbers, not as text', () => {
    expect(compare('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compare('0.1.0', '0.1.1')).toBeLessThan(0)
    expect(compare('v2.0.0', '2.0.0')).toBe(0)
  })

  it('puts a prerelease before its release', () => {
    expect(compare('1.0.0-beta.1', '1.0.0')).toBeLessThan(0)
  })
})

describe('updateLevel', () => {
  it('is none when up to date, ahead or unreadable', () => {
    expect(updateLevel('1.2.3', 'v1.2.3')).toBe('none')
    expect(updateLevel('1.3.0', 'v1.2.9')).toBe('none')
    expect(updateLevel('', 'v1.2.9')).toBe('none')
    expect(updateLevel('1.2.3', 'nightly')).toBe('none')
  })

  it('lets smaller updates pass', () => {
    expect(updateLevel('1.2.3', 'v1.2.4')).toBe('minor')
    expect(updateLevel('1.2.3', 'v1.5.0')).toBe('minor')
    expect(updateLevel('0.1.0', 'v0.1.4')).toBe('minor')
  })

  it('flags a newer major version', () => {
    expect(updateLevel('1.9.9', 'v2.0.0')).toBe('major')
  })

  it('treats a newer minor version before 1.0 as breaking', () => {
    expect(updateLevel('0.1.0', 'v0.2.0')).toBe('major')
    expect(updateLevel('0.9.0', 'v1.0.0')).toBe('major')
  })

  it('flags any newer version that fixes a security problem', () => {
    expect(updateLevel('1.2.3', 'v1.2.4', true)).toBe('major')
    expect(updateLevel('1.2.3', 'v1.2.3', true)).toBe('none')
  })
})

describe('declaresSecurityFix', () => {
  it('finds the marker on a line of its own', () => {
    expect(declaresSecurityFix('Security: yes')).toBe(true)
    expect(declaresSecurityFix('## Notes\n\n- security: Yes\n* feat(cards): study as cloze (#83)')).toBe(true)
  })

  it('ignores the word anywhere else, as release notes are made from PR titles', () => {
    expect(declaresSecurityFix('* docs: update the security policy (#101)')).toBe(false)
    expect(declaresSecurityFix('* fix(security): escape deck names (#102)')).toBe(false)
    expect(declaresSecurityFix('Fixes CVE-2026-1234')).toBe(false)
    expect(declaresSecurityFix('Security: no')).toBe(false)
    expect(declaresSecurityFix('Not Security: yes, really')).toBe(false)
  })
})
