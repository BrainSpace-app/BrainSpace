import { describe, expect, it } from 'vitest'
import { childFolder, insideRoot, splitFolder } from './folderPath'

describe('folder targets in the mobile app', () => {
  const root = 'content://com.android.externalstorage.documents/tree/primary%3ASync'

  it('names a folder inside the chosen one', () => {
    const inner = childFolder(root, 'BrainSpace')
    expect(splitFolder(inner)).toEqual({ root, inside: 'BrainSpace' })
    expect(splitFolder(childFolder(inner, 'more'))).toEqual({ root, inside: 'BrainSpace/more' })
    expect(splitFolder(root)).toEqual({ root, inside: '' })
  })

  it('finds a file from the root', () => {
    expect(insideRoot(root, 'format.json')).toEqual({ root, path: 'format.json' })
    expect(insideRoot(childFolder(root, 'BrainSpace'), 'devices/a/1')).toEqual({ root, path: 'BrainSpace/devices/a/1' })
    expect(insideRoot(root, '')).toEqual({ root, path: '' })
  })
})
