// The RPC between the main process and the window sends JSON. Images and audio (Uint8Array) go across as
// base64 in a small wrapper object, and are turned back into bytes on the other side.

const BYTES = '__bytes'

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  // in chunks: String.fromCharCode takes a limited number of arguments
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** A value with every Uint8Array (also inside arrays and objects) made JSON-safe. */
export function toWire(value: unknown): unknown {
  if (value instanceof Uint8Array) return { [BYTES]: toBase64(value) }
  if (Array.isArray(value)) return value.map(toWire)
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toWire(v)]))
  return value
}

/** The reverse of `toWire`. */
export function fromWire(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fromWire)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record[BYTES] === 'string' && Object.keys(record).length === 1) return fromBase64(record[BYTES])
    return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, fromWire(v)]))
  }
  return value
}
