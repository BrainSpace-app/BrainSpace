import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export function writeFileSafely(file: string, text: string): void {
  const copy = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`)
  try {
    writeDurably(copy, text)
  } catch (e) {
    rmSync(copy, { force: true })
    throw e
  }
  try {
    writeFileSync(file, text, 'utf8')
  } catch (e) {
    renameSync(copy, file)
    throw e
  }
  rmSync(copy, { force: true })
}

function writeDurably(file: string, text: string): void {
  const fd = openSync(file, 'wx')
  try {
    writeFileSync(fd, text, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
