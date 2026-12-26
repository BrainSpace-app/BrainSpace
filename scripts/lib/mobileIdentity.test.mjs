import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { androidIdentityProperties, androidVersionCode, mobileAppId } from './mobileIdentity.ts'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const { repository, version } = JSON.parse(read('package.json'))

const PUBLISHED_APP_ID = 'io.github.brainspacelabs.brainspace'

const oldestFirst = [
  '0.4.1',
  '0.4.2-alpha',
  '0.4.2-alpha.1',
  '0.4.2-alpha.29',
  '0.4.2-beta',
  '0.4.2-beta.2',
  '0.4.2-beta.11',
  '0.4.2-rc.1',
  '0.4.2-rc.29',
  '0.4.2',
  '0.4.10',
  '0.4.999',
  '0.5.0-alpha',
  '0.10.0',
  '0.999.999',
  '1.0.0-rc.1',
  '1.0.0',
  '20.999.999'
]

describe('mobileAppId', () => {
  it('stays the ID that installed apps have', () => {
    expect(mobileAppId(repository)).toBe(PUBLISHED_APP_ID)
  })

  it('is the bundle identifier of every iOS configuration', () => {
    const project = read('mobile/ios/App/App.xcodeproj/project.pbxproj')
    const identifiers = [...project.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = (.+);/g)].map(([, id]) => id)
    expect(identifiers).toEqual([PUBLISHED_APP_ID, PUBLISHED_APP_ID])
  })

  it.each(['', 'BrainSpace', 'a/b/c', '/BrainSpace', '1labs/BrainSpace', '---/BrainSpace'])('rejects %j', (name) => {
    expect(() => mobileAppId(name)).toThrow('no app ID')
  })
})

describe('androidVersionCode', () => {
  it('supports the version in package.json', () => {
    expect(androidVersionCode(version)).toBeGreaterThan(0)
  })

  it('rises with every newer version', () => {
    const codes = oldestFirst.map(androidVersionCode)
    expect(codes).toEqual([...new Set(codes)].sort((a, b) => a - b))
  })

  it("stays below Android's largest version code", () => {
    expect(androidVersionCode('20.999.999')).toBeLessThanOrEqual(2_100_000_000)
  })

  it.each(['1.0', 'v1.0.0', '01.0.0', '1.0.0-1', '1.0.0-rc1', '1.0.0-rc.0', '1.0.0-rc.1.1', '1.0.0+1'])(
    'rejects %s',
    (unsupported) => {
      expect(() => androidVersionCode(unsupported)).toThrow('no Android version code')
    }
  )

  it.each(['21.0.0', '0.1000.0', '0.0.1000', '1.0.0-rc.30'])('rejects %s as too large', (tooLarge) => {
    expect(() => androidVersionCode(tooLarge)).toThrow('too large')
  })
})

it('writes the properties the Gradle build reads', () => {
  expect(androidIdentityProperties('BrainSpace-labs/BrainSpace', '0.4.1')).toBe(
    'applicationId=io.github.brainspacelabs.brainspace\nversionCode=400199\nversionName=0.4.1\n'
  )
})
