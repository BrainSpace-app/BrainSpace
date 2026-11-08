import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { fileType, readPendingFiles, removePendingFile, storePendingFile, sweepPendingFiles } from '../chatFiles'

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
const DAY = 24 * 60 * 60 * 1000
let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'brainspace-chat-files-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('identifies images by their bytes and rejects other files', () => {
  expect(fileType(PNG)).toBe('image/png')
  expect(fileType(Buffer.from('ffd8ffe0', 'hex'))).toBe('image/jpeg')
  expect(fileType(Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'))).toBe('image/gif')
  expect(fileType(Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'))).toBe('image/webp')
  expect(fileType(Buffer.concat([PNG, Buffer.from('trailing bytes')]))).toBe('image/png')
  for (const bytes of [Buffer.from('<svg/>'), Buffer.from('RIFFxxxxWAVE'), Buffer.alloc(0)])
    expect(() => fileType(bytes)).toThrow('corrupt or unsupported')
})

it('stores an upload under a pending name, typed by its bytes', async () => {
  const stored = await storePendingFile(dir, PNG)
  expect(stored).toMatchObject({ mediaType: 'image/png', size: PNG.length })
  expect(stored.id).toMatch(/^pending-[a-f0-9-]{36}\.png$/)
  expect(readFileSync(join(dir, stored.id))).toEqual(PNG)
  await expect(storePendingFile(dir, Buffer.from('<svg/>'))).rejects.toThrow('unsupported')
  await expect(storePendingFile(dir, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]))).rejects.toThrow('5 MiB')
  expect(readdirSync(dir)).toEqual([stored.id])
})

it('reads metadata from the stored file, ignoring what the window claims', async () => {
  const stored = await storePendingFile(dir, PNG)
  const [{ file, bytes }] = await readPendingFiles(dir, [{ kind: 'image', id: stored.id, title: 'Test', mediaType: 'image/jpeg', size: 0 }])
  expect(file).toEqual({ kind: 'image', id: stored.id, title: 'Test', mediaType: 'image/png', size: PNG.length })
  expect(bytes).toEqual(PNG)
})

it('enforces the total byte limit using the files on disk, ignoring falsified sizes', async () => {
  const stored = await Promise.all(Array.from({ length: 5 }, () => storePendingFile(dir, Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024 + 100)]))))
  await expect(readPendingFiles(dir, stored.map((s) => ({ title: 'Large.png', ...s, size: 0 })))).rejects.toThrow('20 MiB')
})

it('removes only pending uploads, and sweeps only old ones', async () => {
  const saved = `chat-1-${'0'.repeat(36)}.png`
  writeFileSync(join(dir, saved), PNG)
  removePendingFile(dir, saved)
  expect(existsSync(join(dir, saved))).toBe(true)

  const removed = await storePendingFile(dir, PNG)
  removePendingFile(dir, removed.id)
  expect(existsSync(join(dir, removed.id))).toBe(false)

  const fresh = await storePendingFile(dir, PNG)
  const stale = await storePendingFile(dir, PNG)
  const old = new Date(Date.now() - 2 * DAY)
  utimesSync(join(dir, stale.id), old, old)
  utimesSync(join(dir, saved), old, old)
  sweepPendingFiles(dir)
  expect(readdirSync(dir).sort()).toEqual([saved, fresh.id].sort())
})

// Made with Ghostscript: an owner password and RC4 128-bit encryption, as a real locked PDF has.
const ENCRYPTED_PDF = 'JVBERi0xLjcKJcfsj6IKJSVJbnZvY2F0aW9uOiBncyAtcSAtZEJBVENIIC1kTk9QQVVTRSAtc0RFVklDRT1wZGZ3cml0ZSAtc093bmVyUGFzc3dvcmQ9PyAtZEVuY3J5cHRpb25SPTMgLWRLZXlMZW5ndGg9MTI4IC1kUGVybWlzc2lvbnM9LTQ0IC1zT3V0cHV0RmlsZT0/ID8gPwo1IDAgb2JqCjw8L0xlbmd0aCA2IDAgUi9GaWx0ZXIgL0ZsYXRlRGVjb2RlPj4Kc3RyZWFtCn5ybYby1XnEQZy6yIOVQhqd1gtCcjG1ZW5kc3RyZWFtCmVuZG9iago0IDAgb2JqCjw8L1R5cGUvUGFnZS9NZWRpYUJveCBbMCAwIDYxMiA3OTJdCi9QYXJlbnQgMyAwIFIKL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0KPj4KL0NvbnRlbnRzIDUgMCBSCj4+CmVuZG9iagozIDAgb2JqCjw8IC9UeXBlIC9QYWdlcyAvS2lkcyBbCjQgMCBSCl0gL0NvdW50IDEKPj4KZW5kb2JqCjEgMCBvYmoKPDwvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMyAwIFIKL01ldGFkYXRhIDggMCBSCj4+CmVuZG9iago4IDAgb2JqCjw8L1R5cGUvTWV0YWRhdGEKL1N1YnR5cGUvWE1ML0xlbmd0aCAxMTgzPj5zdHJlYW0KPD94cGFja2V0IGJlZ2luPSfvu78nIGlkPSdXNU0wTXBDZWhpSHpyZVN6TlRjemtjOWQnPz4KPD9hZG9iZS14YXAtZmlsdGVycyBlc2M9IkNSTEYiPz4KPHg6eG1wbWV0YSB4bWxuczp4PSdhZG9iZTpuczptZXRhLycgeDp4bXB0az0nWE1QIHRvb2xraXQgMi45LjEtMTMsIGZyYW1ld29yayAxLjYnPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnIHhtbG5zOmlYPSdodHRwOi8vbnMuYWRvYmUuY29tL2lYLzEuMC8nPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIiB4bWxuczpwZGY9J2h0dHA6Ly9ucy5hZG9iZS5jb20vcGRmLzEuMy8nIHBkZjpQcm9kdWNlcj0nR1BMIEdob3N0c2NyaXB0IDEwLjA0LjAnLz4KPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9IiIgeG1sbnM6eG1wPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvJz48eG1wOk1vZGlmeURhdGU+MjAyNi0xMS0wM1QxODozOTozOSswMTowMDwveG1wOk1vZGlmeURhdGU+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTExLTAzVDE4OjM5OjM5KzAxOjAwPC94bXA6Q3JlYXRlRGF0ZT4KPHhtcDpDcmVhdG9yVG9vbD5Vbmtub3duQXBwbGljYXRpb248L3htcDpDcmVhdG9yVG9vbD48L3JkZjpEZXNjcmlwdGlvbj4KPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9IiIgeG1sbnM6eGFwTU09J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC9tbS8nIHhhcE1NOkRvY3VtZW50SUQ9J3V1aWQ6MTgxYWIyZmItMGZjYS0xMWZkLTAwMDAtYmRkMWNkZGVmZjg0Jy8+CjxyZGY6RGVzY3JpcHRpb24gcmRmOmFib3V0PSIiIHhtbG5zOmRjPSdodHRwOi8vcHVybC5vcmcvZGMvZWxlbWVudHMvMS4xLycgZGM6Zm9ybWF0PSdhcHBsaWNhdGlvbi9wZGYnPjxkYzp0aXRsZT48cmRmOkFsdD48cmRmOmxpIHhtbDpsYW5nPSd4LWRlZmF1bHQnPlVudGl0bGVkPC9yZGY6bGk+PC9yZGY6QWx0PjwvZGM6dGl0bGU+PC9yZGY6RGVzY3JpcHRpb24+CjwvcmRmOlJERj4KPC94OnhtcG1ldGE+CiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKPD94cGFja2V0IGVuZD0ndyc/PgplbmRzdHJlYW0KZW5kb2JqCjcgMCBvYmoKPDwvRmlsdGVyL0ZsYXRlRGVjb2RlCi9UeXBlL09ialN0bQovTiAyCi9GaXJzdCA4L0xlbmd0aCAxMDI+PnN0cmVhbQrHSSjIaiXMuCxLftN7+4tLeewC46PXz48lp/tmrGngpN3vgR2bbPsHB1F4aHhRP9MxnHRRM/BvHE7FZFIjudXpU9BmXvbC6zzbn2n508F6SN7eANbCdjLnpBxB0NWXQ8lZM8LzFd4KZW5kc3RyZWFtCmVuZG9iago5IDAgb2JqCjw8L0ZpbHRlciAvU3RhbmRhcmQgL1YgMiAvTGVuZ3RoIDEyOCAvUiAzIC9QIC00NCAvTyAod7j7CYAi06s0I36lZDwIcQ6lEj/F+Iv5k6aMyl8StA8pCi9VICh+MFwox5tcXFgd3BnnLPrqjIlcKL9OXk51ikFkAE5W//oBCCk+PgplbmRvYmoKMTAgMCBvYmoKPDwKL1R5cGUgL1hSZWYKL1NpemUgMTEKL1Jvb3QgMSAwIFIgL0luZm8gMiAwIFIKL0lEIFs8Q0NDNDlEMzkxNTVCOTMzOUVDNEExMjVCOTY3NjRGQzU+PENDQzQ5RDM5MTU1QjkzMzlFQzRBMTI1Qjk2NzY0RkM1Pl0KL0VuY3J5cHQgOSAwIFIgL0luZGV4IFswIDExIF0KL1cgWzEgMiAyXQovRmlsdGVyIC9GbGF0ZURlY29kZS9MZW5ndGggNTMKPj4Kc3RyZWFtCnicY2Bg+P+fkXEFAwMTAzsDIyNjLgMDI8NvEDEPIsbAyHYZSDC+ABLs04EEhwYDAwDsdgdaCmVuZHN0cmVhbQplbmRvYmoKc3RhcnR4cmVmCjIwODgKJSVFT0YK'

const pdf = async (pages: number): Promise<Buffer> => {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pages; i++) doc.addPage()
  return Buffer.from(await doc.save({ addDefaultPage: false }))
}

it('stores a PDF with its page count, read through compressed object streams', async () => {
  const bytes = await pdf(12)
  const stored = await storePendingFile(dir, bytes)
  expect(stored).toMatchObject({ kind: 'pdf', mediaType: 'application/pdf', size: bytes.length, pages: 12 })
  expect(stored.id).toMatch(/^pending-[a-f0-9-]{36}\.pdf$/)
  const [{ file }] = await readPendingFiles(dir, [{ ...stored, title: 'Notes.pdf', kind: 'pdf', mediaType: 'application/pdf', pages: 1 }])
  expect(file).toMatchObject({ kind: 'pdf', pages: 12 })
})

it('refuses PDFs the API would reject before anything is stored', async () => {
  await expect(storePendingFile(dir, await pdf(101))).rejects.toThrow('101 pages')
  await expect(storePendingFile(dir, Buffer.from('%PDF-1.7 not really'))).rejects.toThrow('corrupt or unsupported')
  await expect(storePendingFile(dir, await pdf(0))).rejects.toThrow('corrupt or unsupported')
  const encrypted = Buffer.from(ENCRYPTED_PDF, 'base64')
  await expect(storePendingFile(dir, encrypted)).rejects.toThrow('password-protected')
  await expect(storePendingFile(dir, Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(20 * 1024 * 1024)]))).rejects.toThrow('20 MiB')
  expect(readdirSync(dir)).toEqual([])
})
