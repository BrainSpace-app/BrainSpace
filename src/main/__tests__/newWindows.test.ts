import { expect, it } from 'vitest'
import { webAddressOfNewWindow } from '../newWindows'

it('takes the web address a page wants to open in a new window', () => {
  expect(webAddressOfNewWindow({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', isCmdClick: false })).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  expect(webAddressOfNewWindow('http://example.com')).toBe('http://example.com/')
})

it('ignores everything that is not a web address', () => {
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'views://mainview/index.html', 'x-apple.systempreferences:com.apple.preference.security', 'example.com', ''])
    expect(webAddressOfNewWindow({ url })).toBeNull()
  expect(webAddressOfNewWindow({ isCmdClick: true })).toBeNull()
  expect(webAddressOfNewWindow(null)).toBeNull()
})
