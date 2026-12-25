import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pathInFolder } from '../savePath'

const systems = [
  { system: 'macOS and Linux', path: posix, folder: '/Users/me/Downloads' },
  { system: 'Windows', path: win32, folder: 'C:\\Users\\me\\Downloads' },
  { system: 'a Windows drive', path: win32, folder: 'D:\\' }
]

describe.each(systems)('pathInFolder on $system', ({ path, folder }) => {
  it('keeps an ordinary name', () => {
    expect(pathInFolder(folder, 'cards-2026-01-01.tar.gz', path)).toBe(path.join(folder, 'cards-2026-01-01.tar.gz'))
  })

  it.each(['cards./../../../Library/x.plist', 'cards.\\..\\..\\Startup\\x.bat', '../x', '..\\x', '/etc/x', 'C:\\x', '\\\\server\\share\\x'])('keeps %s inside the folder', (name) => {
    expect(path.dirname(pathInFolder(folder, name, path))).toBe(folder)
  })

  it.each(['', '.', '..', '.. ', ' '])('refuses “%s”', (name) => {
    expect(() => pathInFolder(folder, name, path)).toThrow('is not a file name')
  })
})
