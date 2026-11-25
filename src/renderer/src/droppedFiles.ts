/** A file or folder dragged in from the computer, read through before anything is written. */
export type Dropped = { kind: 'file'; name: string; file: File } | { kind: 'folder'; name: string; children: Dropped[] }

type DroppedFile = Extract<Dropped, { kind: 'file' }>
type DroppedFolder = Extract<Dropped, { kind: 'folder' }>

/** A file or folder that could not be written, and why. */
export interface Failed {
  name: string
  error: string
}

/** How dropped things get into the notes folder: `window.api`'s calls, passed in for the tests. */
export interface Writer {
  createFolder(parent: string, name: string): Promise<string>
  saveFile(folder: string, name: string, base64: string): Promise<string>
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function readFolder(entry: FileSystemDirectoryEntry): Promise<DroppedFolder> {
  const reader = entry.createReader()
  const children: Dropped[] = []
  // a reader hands the entries out in batches until one is empty
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!batch.length) break
    for (const child of batch) {
      if (child.name.startsWith('.')) continue
      if (child.isDirectory) children.push(await readFolder(child as FileSystemDirectoryEntry))
      else children.push({ kind: 'file', name: child.name, file: await new Promise<File>((resolve, reject) => (child as FileSystemFileEntry).file(resolve, reject)) })
    }
  }
  return { kind: 'folder', name: entry.name, children }
}

/** What was dropped, folders with everything in them except hidden files. */
export async function readDropped(items: readonly { file: File | null; entry: FileSystemEntry | null }[]): Promise<Dropped[]> {
  const out: Dropped[] = []
  for (const { file, entry } of items) {
    const name = entry?.name ?? file?.name ?? ''
    if (name.startsWith('.')) continue
    if (entry?.isDirectory) out.push(await readFolder(entry as FileSystemDirectoryEntry))
    else if (file) out.push({ kind: 'file', name: file.name, file })
  }
  return out
}

export const countFiles = (list: readonly Dropped[]): number => list.reduce((n, d) => n + (d.kind === 'file' ? 1 : countFiles(d.children)), 0)

/** A file's bytes as base64, encoded by the browser without holding up the page. */
export const base64Of = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = reader.result as string
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'))
    reader.readAsDataURL(blob)
  })

/** Runs the jobs, `at` of them at a time. */
async function inTurns(jobs: (() => Promise<void>)[], at: number): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < jobs.length) await jobs[next++]()
  }
  await Promise.all(Array.from({ length: Math.min(at, jobs.length) }, worker))
}

/**
 * Writes a dropped file or folder into `into`: the folders first, then the files a few at a time. A file or inner
 * folder that fails is noted in `failed` and the rest go on. `onFiles` is called with how many files are through,
 * written or not. Returns the path made, or null when not even that could be.
 */
export async function writeDropped(item: Dropped, into: string, writer: Writer, onFiles: (n: number) => void, failed: Failed[]): Promise<string | null> {
  const save = async (folder: string, file: DroppedFile): Promise<string | null> => {
    try {
      return await writer.saveFile(folder, file.name, await base64Of(file.file))
    } catch (e) {
      failed.push({ name: file.name, error: message(e) })
      return null
    } finally {
      onFiles(1)
    }
  }
  if (item.kind === 'file') return save(into, item)

  const files: { folder: string; file: DroppedFile }[] = []
  const makeFolder = async (folder: DroppedFolder, parent: string): Promise<string | null> => {
    let made: string
    try {
      made = await writer.createFolder(parent, folder.name)
    } catch (e) {
      failed.push({ name: folder.name, error: message(e) })
      onFiles(countFiles(folder.children))
      return null
    }
    for (const child of folder.children) {
      if (child.kind === 'file') files.push({ folder: made, file: child })
      else await makeFolder(child, made)
    }
    return made
  }
  const made = await makeFolder(item, into)
  await inTurns(
    files.map(({ folder, file }) => async () => void (await save(folder, file))),
    4
  )
  return made
}
