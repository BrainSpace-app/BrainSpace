import { describe, expect, it } from 'vitest'
import { appImageUpdateInformation } from './appimage.mjs'

describe('appImageUpdateInformation', () => {
  it('points a release at the .zsync file of its architecture in the latest GitHub release', () => {
    expect(appImageUpdateInformation('1.2.3', 'x64', 'owner/project')).toBe(
      'gh-releases-zsync|owner|project|latest|BrainSpace-*-linux-x64.AppImage.zsync'
    )
    expect(appImageUpdateInformation('1.2.3', 'arm64', 'owner/project')).toBe(
      'gh-releases-zsync|owner|project|latest|BrainSpace-*-linux-arm64.AppImage.zsync'
    )
  })

  it('matches the name the AppImage is released under', () => {
    const pattern = appImageUpdateInformation('1.2.3', 'x64', 'owner/project').split('|').at(-1)
    const matches = new RegExp(`^${pattern.replaceAll('.', '\\.').replace('*', '.*')}$`)
    expect(matches.test('BrainSpace-1.2.3-linux-x64.AppImage.zsync')).toBe(true)
    expect(matches.test('BrainSpace-1.2.3-linux-arm64.AppImage.zsync')).toBe(false)
  })

  it('gives a prerelease none', () => {
    expect(appImageUpdateInformation('1.2.3-beta.1', 'x64', 'owner/project')).toBeNull()
  })
})
