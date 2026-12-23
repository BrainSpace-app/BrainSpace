export function webAddress(input: string): URL | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

function seconds(time: string | null): number {
  if (!time) return 0
  if (/^\d+$/.test(time)) return Number(time)
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(time)
  return match ? Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0) : 0
}

function youTubeId(url: URL): string | null {
  const host = url.hostname.replace(/^(www|m)\./, '')
  if (host === 'youtu.be') return url.pathname.slice(1).split('/')[0] || null
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null
  if (url.pathname === '/watch') return url.searchParams.get('v')
  const [, kind, id] = url.pathname.split('/')
  return ['embed', 'shorts', 'live'].includes(kind) && id ? id : null
}

export interface YouTubeVideo {
  id: string
  start: number
}

export const isYouTubeId = (id: string): boolean => /^[\w-]{6,}$/.test(id)

export function youTubeVideo(input: string): YouTubeVideo | null {
  const url = webAddress(input)
  const id = url && youTubeId(url)
  return id && isYouTubeId(id) ? { id, start: seconds(url.searchParams.get('t') ?? url.searchParams.get('start')) } : null
}

const startQuery = (start: number): string => (start ? `?start=${start}` : '')

export const youTubeEmbed = ({ id, start }: YouTubeVideo): string => `https://www.youtube-nocookie.com/embed/${id}${startQuery(start)}`

export const youTubePlayerPath = ({ id, start }: YouTubeVideo): string => `player/youtube/${id}${startQuery(start)}`

export function videoEmbed(input: string): string | null {
  const url = webAddress(input)
  if (!url) return null
  const youTube = youTubeVideo(input)
  if (youTube) return youTubeEmbed(youTube)
  const vimeo = url.hostname.replace(/^www\./, '') === 'vimeo.com' ? /^\/(\d+)/.exec(url.pathname)?.[1] : null
  if (vimeo) return `https://player.vimeo.com/video/${vimeo}`
  return null
}

export function linkEmbed(input: string): string | null {
  const video = videoEmbed(input)
  if (video) return video
  const url = webAddress(input)
  return url?.protocol === 'https:' ? url.href : null
}

export function linkLabel(input: string): string {
  const url = webAddress(input)
  return url ? url.hostname.replace(/^www\./, '') : input.trim()
}

export const LINK_EXTENSION = '.url'

export const isLinkFile = (path: string): boolean => path.toLowerCase().endsWith(LINK_EXTENSION)

export function linkFileText(url: string): string {
  return `[InternetShortcut]\r\nURL=${url}\r\n`
}

export function linkOfFile(text: string): string | null {
  const line = text.split(/\r?\n/).find((l) => /^\s*URL\s*=/i.test(l))
  const address = line ? webAddress(line.slice(line.indexOf('=') + 1)) : null
  return address?.href ?? null
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

export function suggestedLinkName(input: string): string {
  const url = webAddress(input)
  if (!url) return 'Link'
  const site = url.hostname.replace(/^www\./, '')
  const last = decoded(url.pathname.split('/').filter(Boolean).at(-1) ?? '').replace(/\.[a-z\d]+$/i, '').replace(/[-_]+/g, ' ')
  const video = videoEmbed(input) ? 'Video' : ''
  const name = [site, last && !/^watch$/i.test(last) ? last : video].filter(Boolean).join(' – ')
  return name.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80).trim() || 'Link'
}
