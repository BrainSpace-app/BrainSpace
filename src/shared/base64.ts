const CHUNK = 0x8000

export function toBase64(data: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < data.length; at += CHUNK) binary += String.fromCharCode(...data.subarray(at, at + CHUNK))
  return btoa(binary)
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const data = new Uint8Array(binary.length)
  for (let at = 0; at < binary.length; at++) data[at] = binary.charCodeAt(at)
  return data
}
