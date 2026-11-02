import { describe, expect, it } from 'vitest'
import { dialogFileTypes } from '../fileDialog'

describe('dialogFileTypes', () => {
  it('passes extensions on macOS and Windows', () => {
    expect(dialogFileTypes(['csv', 'tsv', 'txt'], 'darwin')).toBe('csv,tsv,txt')
    expect(dialogFileTypes(['apkg'], 'win32')).toBe('apkg')
  })

  it('makes patterns in any case on Linux, where GTK takes them as they are', () => {
    expect(dialogFileTypes(['csv', 'tsv', 'txt'], 'linux')).toBe('*.[cC][sS][vV],*.[tT][sS][vV],*.[tT][xX][tT]')
    expect(dialogFileTypes(['mp3'], 'linux')).toBe('*.[mM][pP]3')
  })
})
