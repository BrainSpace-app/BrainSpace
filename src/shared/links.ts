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

export function videoEmbed(input: string): string | null {
  const url = webAddress(input)
  if (!url) return null
  const youTube = youTubeId(url)
  if (youTube && /^[\w-]{6,}$/.test(youTube)) {
    const start = seconds(url.searchParams.get('t') ?? url.searchParams.get('start'))
    return `https://www.youtube-nocookie.com/embed/${youTube}${start ? `?start=${start}` : ''}`
  }
  const vimeo = url.hostname.replace(/^www\./, '') === 'vimeo.com' ? /^\/(\d+)/.exec(url.pathname)?.[1] : null
  if (vimeo) return `https://player.vimeo.com/video/${vimeo}`
  return null
}

export function linkEmbed(input: string): string | null {
  return videoEmbed(input) ?? webAddress(input)?.href ?? null
}

export function linkLabel(input: string): string {
  const url = webAddress(input)
  return url ? url.hostname.replace(/^www\./, '') : input.trim()
}
