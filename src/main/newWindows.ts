export function webAddressOfNewWindow(detail: unknown): string | null {
  const address = typeof detail === 'object' && detail !== null && 'url' in detail ? detail.url : detail
  if (typeof address !== 'string') return null
  try {
    const url = new URL(address)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
