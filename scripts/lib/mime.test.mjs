import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FILE_TYPES, iconName, mimeXml } from './mime.mjs'

describe('the file types for Linux', () => {
  it('names a MIME type and an icon file that exists for each file extension of the app', () => {
    expect(FILE_TYPES.map((type) => type.ext)).toEqual(['bsdeck', 'bsspace', 'bsplugin'])
    for (const type of FILE_TYPES) expect(existsSync(join(import.meta.dirname, '../../resources', type.icon))).toBe(true)
  })

  it('names the icon after the MIME type, as icon themes do', () => {
    expect(iconName(FILE_TYPES[0])).toBe('application-x-brainspace-deck')
  })

  it('describes each extension in the shared-mime-info format', () => {
    const xml = mimeXml()
    for (const type of FILE_TYPES) {
      expect(xml).toContain(`<mime-type type="${type.mime}">`)
      expect(xml).toContain(`<glob pattern="*.${type.ext}"/>`)
    }
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
  })
})
