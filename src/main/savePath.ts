import { join } from 'node:path'

export function pathInFolder(folder: string, fileName: string, path: { join: typeof join } = { join }): string {
  const name = fileName.replace(/[/\\]/g, '-')
  if (/^[.\s]*$/.test(name)) throw new Error(`“${fileName}” is not a file name`)
  return path.join(folder, name)
}
