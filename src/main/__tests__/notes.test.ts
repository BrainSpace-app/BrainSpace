import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Notes } from '../notes'
import { movedPath, noteCount } from '../../shared/notes'

let root: string
let notes: Notes

beforeEach(() => {
  root = join(mkdtempSync(join(tmpdir(), 'brainspace-notes-')), 'Notes')
  notes = new Notes(root)
})
afterEach(() => rmSync(join(root, '..'), { recursive: true, force: true }))

describe('Notes', () => {
  it('lists folders first, then notes, by name, leaving out other and hidden files', () => {
    mkdirSync(join(root, 'Neuroscience', 'Lectures'), { recursive: true })
    mkdirSync(join(root, '.git'))
    writeFileSync(join(root, 'Inbox.md'), '')
    writeFileSync(join(root, 'picture.png'), '')
    writeFileSync(join(root, 'Neuroscience', 'Synapses.md'), '')
    writeFileSync(join(root, 'Neuroscience', 'Lectures', 'Week 10.md'), '')
    writeFileSync(join(root, 'Neuroscience', 'Lectures', 'Week 2.md'), '')

    expect(notes.tree()).toEqual([
      {
        kind: 'folder',
        path: 'Neuroscience',
        name: 'Neuroscience',
        children: [
          {
            kind: 'folder',
            path: 'Neuroscience/Lectures',
            name: 'Lectures',
            children: [
              { kind: 'note', path: 'Neuroscience/Lectures/Week 2.md', name: 'Week 2' },
              { kind: 'note', path: 'Neuroscience/Lectures/Week 10.md', name: 'Week 10' }
            ]
          },
          { kind: 'note', path: 'Neuroscience/Synapses.md', name: 'Synapses' }
        ]
      },
      { kind: 'note', path: 'Inbox.md', name: 'Inbox' }
    ])
  })

  it('creates the notes folder when it is missing', () => {
    expect(notes.tree()).toEqual([])
  })

  it('creates, writes and reads notes as .md files on disk', () => {
    const folder = notes.createFolder('', 'Spanish')
    const path = notes.createNote(folder, ' Verbs ')
    expect(path).toBe('Spanish/Verbs.md')
    notes.write(path, '# Verbs\n')
    expect(readFileSync(join(root, 'Spanish', 'Verbs.md'), 'utf8')).toBe('# Verbs\n')
    expect(notes.read(path)).toBe('# Verbs\n')
  })

  it('refuses names that exist already or are not one plain name', () => {
    notes.createNote('', 'Inbox')
    expect(() => notes.createNote('', 'Inbox')).toThrow('“Inbox.md” already exists')
    expect(() => notes.createNote('', 'a/b')).toThrow('A name cannot contain')
    expect(() => notes.createFolder('', '.hidden')).toThrow('cannot start with a dot')
    expect(() => notes.createNote('', '  ')).toThrow('Enter a name')
  })

  it('never reaches outside the notes folder', () => {
    expect(() => notes.read('../secret.md')).toThrow('Not a path in the notes folder')
    expect(() => notes.createNote('a/../..', 'x')).toThrow('Not a path in the notes folder')
  })

  it('renames notes, keeping .md, and folders with what is inside', () => {
    const folder = notes.createFolder('', 'Lectures')
    notes.createNote(folder, 'Week 1')
    expect(notes.rename('Lectures/Week 1.md', 'Week 1 – Neurons')).toBe('Lectures/Week 1 – Neurons.md')
    expect(notes.rename('Lectures', 'Talks')).toBe('Talks')
    expect(notes.read('Talks/Week 1 – Neurons.md')).toBe('')
  })

  it('does not rename over another note', () => {
    notes.createNote('', 'A')
    notes.createNote('', 'B')
    expect(() => notes.rename('A.md', 'B')).toThrow('“B.md” already exists')
  })

  it('does not write a note that was moved away', () => {
    const path = notes.createNote('', 'Old')
    notes.rename(path, 'New')
    expect(() => notes.write(path, 'text')).toThrow('This note was moved or deleted')
    expect(notes.tree()).toEqual([{ kind: 'note', path: 'New.md', name: 'New' }])
  })
})

describe('note paths', () => {
  it('follows a renamed folder', () => {
    expect(movedPath('Neuro/Lectures/W1.md', 'Neuro', 'Brain')).toBe('Brain/Lectures/W1.md')
    expect(movedPath('Neurons.md', 'Neuro', 'Brain')).toBe('Neurons.md')
  })

  it('counts the notes in a folder and its subfolders', () => {
    expect(
      noteCount({
        kind: 'folder',
        path: 'A',
        name: 'A',
        children: [
          { kind: 'note', path: 'A/x.md', name: 'x' },
          { kind: 'folder', path: 'A/B', name: 'B', children: [{ kind: 'note', path: 'A/B/y.md', name: 'y' }] }
        ]
      })
    ).toBe(2)
  })
})
