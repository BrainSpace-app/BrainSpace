import { describe, expect, it } from 'vitest'
import { safeMediaName } from '../../../src/shared/mediaNames'
import { imageType, plainText } from './text'

describe('plainText', () => {
  it('drops formatting, keeps line breaks and bullets', () => {
    expect(plainText('<p>One<br>Two</p><ul><li>a</li><li>b</li></ul>')).toBe('One\nTwo\n• a\n• b')
  })

  it('marks images and decodes entities', () => {
    expect(plainText('Fish &amp; chips <img src="a.png"> &lt;3')).toBe('Fish & chips [image] <3')
  })

  it('keeps TeX formulas as they are', () => {
    expect(plainText('<div>\\(x^2 + y^2\\)</div>')).toBe('\\(x^2 + y^2\\)')
  })
})

describe('safeMediaName', () => {
  it('accepts plain file names', () => {
    expect(safeMediaName(' diagram 1.png ')).toBe('diagram 1.png')
  })

  it.each(['', '.', '..', '../secret.png', 'a/b.png', 'a\\b.png', 'C:x.png'])('rejects %j', (name) => {
    expect(safeMediaName(name)).toBeNull()
  })
})

describe('imageType', () => {
  it('knows the formats OpenAI takes', () => {
    expect(imageType('a.PNG')).toBe('image/png')
    expect(imageType('a.jpeg')).toBe('image/jpeg')
    expect(imageType('a.heic')).toBeNull()
    expect(imageType('a.svg')).toBeNull()
  })
})
