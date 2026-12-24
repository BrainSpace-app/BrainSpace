export function refuseCredentials(url: URL): void {
  if (url.username || url.password) throw new Error('Leave the user name and password out of the address and enter them separately.')
}

/** The server's address as it is used, or an error: tokens and data must not travel unencrypted. */
export function serverUrl(value: string): string {
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`)
  } catch {
    throw new Error('Enter the address of the sync server, e.g. https://sync.example.org')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('The address of the sync server must start with https://')
  refuseCredentials(url)
  url.hash = ''
  url.search = ''
  return url.href.replace(/\/+$/, '')
}
