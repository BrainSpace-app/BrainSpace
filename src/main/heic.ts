import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const isHeic = (name: string): boolean => /\.(heic|heif)$/i.test(name)

/** A program that converts HEIC to JPEG, with its arguments for the input and output file. */
export interface HeicConverter {
  file: string
  args: (input: string, output: string) => string[]
}

/**
 * How to convert HEIC here: macOS's built-in `sips`; on Linux `heif-convert` (libheif), else ImageMagick (`magick`,
 * then `convert`), found on the PATH. Null when there is none.
 */
export function heicConverter(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (file: string) => boolean): HeicConverter | null {
  if (platform === 'darwin') {
    return { file: '/usr/bin/sips', args: (input, output) => ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', input, '--out', output] }
  }
  if (platform !== 'linux') return null
  const dirs = (env.PATH ?? '/usr/bin:/usr/local/bin').split(':').filter(Boolean)
  const find = (name: string): string | undefined => dirs.map((dir) => `${dir}/${name}`).find((file) => exists(file))
  const heifConvert = find('heif-convert')
  if (heifConvert) return { file: heifConvert, args: (input, output) => ['-q', '90', input, output] }
  const magick = find('magick') ?? find('convert')
  if (magick) return { file: magick, args: (input, output) => [input, '-quality', '90', output] }
  return null
}

/**
 * HEIC photos (iPhone) as JPEG, which the UI can show. Uses macOS's built-in `sips`, on Linux `heif-convert` or
 * ImageMagick (see `heicConverter`).
 */
export async function heicToJpeg(name: string, data: Uint8Array): Promise<{ name: string; data: Uint8Array }> {
  const converter = heicConverter(process.platform, process.env, existsSync)
  if (!converter) {
    throw new Error(
      process.platform === 'linux'
        ? 'Install libheif-examples (heif-convert) or ImageMagick to add HEIC images.'
        : 'HEIC images can only be converted on macOS.'
    )
  }
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-heic-'))
  try {
    const input = join(dir, 'in.heic')
    const output = join(dir, 'out.jpg')
    writeFileSync(input, data)
    await run(converter.file, converter.args(input, output))
    return { name: name.replace(/\.(heic|heif)$/i, '.jpg'), data: readFileSync(output) }
  } catch (e) {
    throw new Error(`Could not convert the HEIC image: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
