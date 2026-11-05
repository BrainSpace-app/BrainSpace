import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const isHeic = (name: string): boolean => /\.(heic|heif)$/i.test(name)

/** HEIC photos (iPhone) as JPEG, which the UI can show. Uses macOS's built-in `sips`. */
export async function heicToJpeg(name: string, data: Uint8Array): Promise<{ name: string; data: Uint8Array }> {
  if (process.platform !== 'darwin') throw new Error('HEIC images can only be converted on macOS.')
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-heic-'))
  try {
    const input = join(dir, 'in.heic')
    const output = join(dir, 'out.jpg')
    writeFileSync(input, data)
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', input, '--out', output])
    return { name: name.replace(/\.(heic|heif)$/i, '.jpg'), data: readFileSync(output) }
  } catch (e) {
    throw new Error(`Could not convert the HEIC image: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
