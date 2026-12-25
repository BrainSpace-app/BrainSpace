import { describe, expect, it } from 'vitest'
import { isLinkFile, linkEmbed, linkFileText, linkLabel, linkOfFile, suggestedLinkName, videoEmbed, webAddress } from './links'

describe('links', () => {
  it('reads web addresses, with or without https, and nothing else', () => {
    expect(webAddress('example.org/page')?.href).toBe('https://example.org/page')
    expect(webAddress('http://example.org')?.href).toBe('http://example.org/')
    expect(webAddress('javascript:alert(1)')).toBeNull()
    expect(webAddress('file:///etc/passwd')).toBeNull()
    expect(webAddress('  ')).toBeNull()
  })

  it('turns YouTube and Vimeo links into their players, with the start time', () => {
    expect(videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(videoEmbed('https://youtu.be/dQw4w9WgXcQ?t=90')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90')
    expect(videoEmbed('youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90')
    expect(videoEmbed('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(videoEmbed('https://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871')
    expect(videoEmbed('https://example.org/video')).toBeNull()
  })

  it('embeds any other web page as it is', () => {
    expect(linkEmbed('https://example.org/slides')).toBe('https://example.org/slides')
    expect(linkEmbed('javascript:alert(1)')).toBeNull()
  })

  it('does not embed an unencrypted page, which the window may not frame, but still plays its video', () => {
    expect(linkEmbed('http://example.com')).toBeNull()
    expect(linkEmbed('http://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871')
  })

  it('labels a link with its site', () => {
    expect(linkLabel('https://www.khanacademy.org/math')).toBe('khanacademy.org')
  })

  it('keeps a link as an internet shortcut file and reads it back', () => {
    const text = linkFileText('https://youtu.be/dQw4w9WgXcQ')
    expect(text).toBe('[InternetShortcut]\r\nURL=https://youtu.be/dQw4w9WgXcQ\r\n')
    expect(linkOfFile(text)).toBe('https://youtu.be/dQw4w9WgXcQ')
    expect(linkOfFile('[InternetShortcut]\nIconIndex=0\nURL=javascript:alert(1)')).toBeNull()
    expect(isLinkFile('Week 1/Lecture.URL')).toBe(true)
    expect(isLinkFile('Week 1/Lecture.pdf')).toBe(false)
  })

  it('suggests a file name from the address', () => {
    expect(suggestedLinkName('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('youtube.com – Video')
    expect(suggestedLinkName('https://en.wikipedia.org/wiki/Fourier_transform')).toBe('en.wikipedia.org – Fourier transform')
    expect(suggestedLinkName('nonsense')).toBe('nonsense')
    expect(suggestedLinkName('https://example.com/100%')).toBe('example.com – 100%')
  })
})
