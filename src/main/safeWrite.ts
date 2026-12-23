import { randomUUID } from 'node:crypto'
import { accessSync, closeSync, constants, fchmodSync, fsyncSync, openSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function writeFileSafely(file: string, text: string): void {
  accessSync(file, constants.W_OK)
  const { mode, birthtime } = statSync(file)
  const copy = join(dirname(file), `.${randomUUID()}.tmp`)
  try {
    writeDurably(copy, text, mode & 0o777)
    if (process.platform === 'darwin') keepCreationDate(copy, birthtime)
    renameSync(copy, file)
  } catch (e) {
    discard(copy)
    throw e
  }
}

function discard(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    return
  }
}

function writeDurably(file: string, text: string, mode: number): void {
  const fd = openSync(file, 'wx')
  try {
    fchmodSync(fd, mode)
    writeFileSync(fd, text, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function keepCreationDate(file: string, created: Date): void {
  utimesSync(file, created, created)
  const now = new Date()
  utimesSync(file, now, now)
}
