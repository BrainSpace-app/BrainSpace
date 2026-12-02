import { describe, expect, it } from 'vitest'
import { detectPlatform } from './platform'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36; wv'

describe('the platform', () => {
  it('tells the desktop systems apart', () => {
    expect(detectPlatform(MAC, false)).toEqual({ mac: true, linux: false, mobile: false })
    expect(detectPlatform(LINUX, false)).toEqual({ mac: false, linux: true, mobile: false })
    expect(detectPlatform(WINDOWS, false)).toEqual({ mac: false, linux: false, mobile: false })
  })

  it('takes neither iOS for the Mac nor Android for Linux', () => {
    expect(detectPlatform(IPHONE, false)).toEqual({ mac: false, linux: false, mobile: true })
    expect(detectPlatform(ANDROID, false)).toEqual({ mac: false, linux: false, mobile: true })
  })

  it('is mobile in the mobile build whatever the user agent says (an iPad asks for the desktop site)', () => {
    expect(detectPlatform(MAC, true)).toEqual({ mac: false, linux: false, mobile: true })
  })
})
