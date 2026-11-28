// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { countFiles, writeDropped, type Dropped, type Failed, type Writer } from './droppedFiles'

const file = (name: string, text = name): Dropped => ({ kind: 'file', name, file: new File([text], name) })

const project: Dropped = {
  kind: 'folder',
  name: 'Exercise_2',
  children: [
    file('Makefile'),
    file('exercise_2.pdf'),
    { kind: 'folder', name: 'libs', children: [file('a.h'), file('b.h'), { kind: 'folder', name: 'deep', children: [file('c.h')] }] },
    { kind: 'folder', name: 'bad:name', children: [file('x.h'), file('y.h')] }
  ]
}

/** Writes into a map, as the notes folder would; a folder named with a colon cannot be made. */
function fakeWriter(failFile?: string) {
  const written = new Map<string, string>()
  const folders: string[] = []
  const existing: string[] = []
  const writer: Writer = {
    createFolder: (parent, name) => {
      if (name.includes(':')) return Promise.reject(new Error('A name cannot contain :'))
      const path = `${parent}/${name}`
      if (folders.includes(path) || existing.includes(path)) return Promise.reject(new Error(`“${name}” already exists`))
      folders.push(path)
      return Promise.resolve(path)
    },
    saveFile: async (folder, name, file) => {
      if (name === failFile) throw new Error('disk full')
      written.set(`${folder}/${name}`, await file.text())
      return `${folder}/${name}`
    }
  }
  return { writer, written, folders, existing }
}

describe('writeDropped', () => {
  it('makes the folders, then writes every file into its folder', async () => {
    const { writer, written, folders } = fakeWriter()
    const failed: Failed[] = []
    const onFiles = vi.fn()
    const made = await writeDropped(project, 'Space', writer, onFiles, failed)
    expect(made).toBe('Space/Exercise_2')
    expect(folders).toEqual(['Space/Exercise_2', 'Space/Exercise_2/libs', 'Space/Exercise_2/libs/deep'])
    expect([...written.keys()].sort()).toEqual([
      'Space/Exercise_2/Makefile',
      'Space/Exercise_2/exercise_2.pdf',
      'Space/Exercise_2/libs/a.h',
      'Space/Exercise_2/libs/b.h',
      'Space/Exercise_2/libs/deep/c.h'
    ])
    expect(written.get('Space/Exercise_2/libs/deep/c.h')).toBe('c.h')
    expect(failed).toEqual([{ name: 'bad:name', error: 'A name cannot contain :' }])
    // every file is counted once, the two in the folder that could not be made too
    expect(onFiles.mock.calls.reduce((n, [k]: number[]) => n + k, 0)).toBe(countFiles([project]))
  })

  it('numbers a dropped folder whose name is taken, as files are numbered', async () => {
    const { writer, written, folders, existing } = fakeWriter()
    existing.push('Space/Exercise_2', 'Space/Exercise_2 2')
    const failed: Failed[] = []
    const made = await writeDropped({ kind: 'folder', name: 'Exercise_2', children: [file('a.h')] }, 'Space', writer, vi.fn(), failed)
    expect(made).toBe('Space/Exercise_2 3')
    expect(folders).toEqual(['Space/Exercise_2 3'])
    expect([...written.keys()]).toEqual(['Space/Exercise_2 3/a.h'])
    expect(failed).toEqual([])
  })

  it('goes on past a file that cannot be written, and says which', async () => {
    const { writer, written } = fakeWriter('a.h')
    const failed: Failed[] = []
    await writeDropped(project, 'Space', writer, () => {}, failed)
    expect(failed).toContainEqual({ name: 'a.h', error: 'disk full' })
    expect(written.has('Space/Exercise_2/libs/b.h')).toBe(true)
  })

  it('writes a single file into the folder and returns its path, or null when it fails', async () => {
    const { writer } = fakeWriter('broken.pdf')
    const failed: Failed[] = []
    expect(await writeDropped(file('notes.md'), 'Space', writer, () => {}, failed)).toBe('Space/notes.md')
    expect(await writeDropped(file('broken.pdf'), 'Space', writer, () => {}, failed)).toBeNull()
    expect(failed).toEqual([{ name: 'broken.pdf', error: 'disk full' }])
  })
})

it('counts the files below dropped folders', () => {
  expect(countFiles([project, file('loose.txt')])).toBe(8)
})
