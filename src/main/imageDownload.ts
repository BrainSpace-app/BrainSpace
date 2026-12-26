import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { MAX_IMAGE_BYTES } from './media'

const MAX_REDIRECTS = 5

const local = new BlockList()
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const)
  local.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) local.addSubnet(net, prefix, 'ipv6')

export const isLocal = (address: string): boolean => local.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')

/** Only the web: an assistant led by a page it read must not fetch this computer's files or the local network. */
export async function checkImageAddress(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https addresses can be downloaded')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address)
  if (addresses.some(isLocal)) throw new Error('Images are not downloaded from this computer or the local network')
}

/** The image a response holds, read up to the size limit and no further. */
export async function readImage(res: Response): Promise<{ bytes: Uint8Array; type: string }> {
  const type = res.headers.get('content-type')?.split(';')[0].trim() ?? ''
  if (!type.startsWith('image/')) throw new Error(`Not an image: the address sent ${type || 'no content type'}`)
  const tooLarge = new Error('The image is larger than 50 MB')
  if (Number(res.headers.get('content-length')) > MAX_IMAGE_BYTES) throw tooLarge
  if (!res.body) return { bytes: new Uint8Array(), type }
  const chunks: Uint8Array[] = []
  let size = 0
  // leaving the loop by throwing cancels the download
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > MAX_IMAGE_BYTES) throw tooLarge
    chunks.push(chunk)
  }
  return { bytes: Buffer.concat(chunks), type }
}

/** Downloads an image from the web, checking the address again after each redirect. */
export async function downloadImage(address: string): Promise<{ bytes: Uint8Array; type: string; url: URL }> {
  let url = new URL(address)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await checkImageAddress(url)
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000) })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url)
      continue
    }
    if (!res.ok) throw new Error(`Could not download the image: ${res.status} ${res.statusText}`)
    return { ...(await readImage(res)), url }
  }
  throw new Error('The address redirects too often')
}
