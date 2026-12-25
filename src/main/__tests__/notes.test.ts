import { Readable } from 'node:stream'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Notes } from '../notes'
import { movedPath, noteCount, noteDate, noteExcerpt, plainLine, plainMatch, relink, resolveNotePath, withoutTitle, wordCount } from '../../shared/notes'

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

  it('merges typing with what changed in the file since, and keeps both versions of one passage', () => {
    notes.createNote('', 'A')
    notes.write('A.md', 'one\ntwo synced')
    expect(notes.save('A.md', 'one typed\ntwo', 'one\ntwo')).toBe('one typed\ntwo synced')
    expect(notes.read('A.md')).toBe('one typed\ntwo synced')
    notes.write('A.md', 'synced')
    expect(notes.save('A.md', 'typed', 'before')).toBe('typed')
    const [other] = notes.tree().map((e) => e.path).filter((path) => path !== 'A.md')
    expect(other).toMatch(/^A \(conflict \d{4}-\d\d-\d\d\)\.md$/)
    expect([notes.read('A.md'), notes.read(other)]).toEqual(['typed', 'synced'])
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
    expect(() => notes.write('../secret.md', 'x')).toThrow('Not a path in the notes folder')
    expect(() => notes.createFolder('..', 'x')).toThrow('Not a path in the notes folder')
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

describe('links between notes', () => {
  const write = (path: string, text: string): void => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const text = (path: string): string => readFileSync(join(root, path), 'utf8')

  it('keeps the links to a renamed note', () => {
    write('Neuro/Synapses.md', 'A synapse.')
    write('Inbox.md', 'See [[Synapses]], [[synapses|these]], [[Neuro/Synapses#Types]] and [[Other]].')
    expect(notes.rename('Neuro/Synapses.md', 'Junctions')).toBe('Neuro/Junctions.md')
    expect(text('Inbox.md')).toBe('See [[Junctions]], [[Junctions|these]], [[Neuro/Junctions#Types]] and [[Other]].')
  })

  it('moves a note or folder into another folder, and links by path follow', () => {
    write('Neuro/Lectures/Week 1.md', 'Start.')
    write('Inbox.md', '[[Week 1]] [[Neuro/Lectures/Week 1]]')
    mkdirSync(join(root, 'Archive'))
    expect(notes.move('Neuro/Lectures', 'Archive')).toBe('Archive/Lectures')
    expect(text('Inbox.md')).toBe('[[Week 1]] [[Archive/Lectures/Week 1]]')
    expect(notes.move('Inbox.md', 'Archive')).toBe('Archive/Inbox.md')
    expect(existsSync(join(root, 'Inbox.md'))).toBe(false)
    expect(() => notes.move('Archive', 'Archive/Lectures')).toThrow('into itself')
    write('Inbox.md', '')
    expect(() => notes.move('Archive/Inbox.md', '')).toThrow('already exists')
  })

  it('finds the notes that link to a note', () => {
    write('Synapses.md', '')
    write('A.md', 'First line\nabout [[Synapses|them]] here\n')
    write('B.md', 'Nothing. [[Synapse]]')
    expect(notes.backlinks('Synapses.md')).toEqual([{ path: 'A.md', name: 'A', line: 'about [[Synapses|them]] here' }])
  })

  it('leaves a link alone when its note did not move', () => {
    const before = [{ kind: 'note' as const, path: 'A.md', name: 'A' }]
    expect(relink('[[A]] [[B]]', before, (path) => path)).toBe('[[A]] [[B]]')
  })
})

describe('searching notes', () => {
  it('finds notes by name first, then by a line of their text', () => {
    writeFileSync(join((mkdirSync(root, { recursive: true }), root), 'Dopamine.md'), 'A transmitter.')
    writeFileSync(join(root, 'Week 3.md'), '# Reward\n\nThe role of DOPAMINE in learning.')
    writeFileSync(join(root, 'Other.md'), 'Nothing here.')
    expect(notes.search('dopamine')).toEqual([
      { path: 'Dopamine.md', name: 'Dopamine', line: null, snippet: '' },
      { path: 'Week 3.md', name: 'Week 3', line: 3, snippet: 'The role of DOPAMINE in learning.' }
    ])
    expect(notes.search('  ')).toEqual([])
  })
})

describe('a line of a note as plain text', () => {
  it.each([
    ['## A **bold** and *slanted* ~~old~~ title', 'A bold and slanted old title'],
    ['- [x] read `notes.ts` and _this_', 'read notes.ts and this'],
    ['> see [[Week 1#Intro|the intro]] and [the site](https://example.org)', 'see the intro and the site'],
    ['1. snake_case_name and 2 * 3 * 4', '1. snake_case_name and 2 * 3 * 4']
  ])('turns %j into plain text', (markdown, text) => {
    expect(plainLine(markdown)).toBe(text)
  })

  it('keeps the Markdown when a search found what it hides', () => {
    expect(plainMatch('[Lecture](https://example.org/dijkstra)', 'lecture')).toBe('Lecture')
    expect(plainMatch('[Lecture](https://example.org/dijkstra)', 'dijkstra')).toBe('[Lecture](https://example.org/dijkstra)')
  })
})

describe('images in notes', () => {
  it('keeps a pasted image beside the note and never overwrites one', () => {
    mkdirSync(join(root, 'Neuro'), { recursive: true })
    const now = new Date('2026-11-12T09:30:05Z')
    expect(notes.saveImage('Neuro/Synapses.md', 'image/png', new Uint8Array([1, 2]), now)).toBe('attachments/image-20261112-093005.png')
    expect(notes.saveImage('Neuro/Synapses.md', 'image/png', new Uint8Array([3]), now)).toBe('attachments/image-20261112-093005-2.png')
    expect([...readFileSync(join(root, 'Neuro', 'attachments', 'image-20261112-093005.png'))]).toEqual([1, 2])
    expect(() => notes.saveImage('Neuro/Synapses.md', 'image/svg+xml', new Uint8Array([1]))).toThrow('Only PNG')
  })

  it('leaves the folder of the images out of the tree for the window, and keeps it in the full one', () => {
    notes.createNote('Neuro', 'Synapses')
    notes.saveImage('Neuro/Synapses.md', 'image/png', new Uint8Array([1]))
    expect(notes.treeWithoutImageFolders([])).toEqual([
      { kind: 'folder', path: 'Neuro', name: 'Neuro', children: [{ kind: 'note', path: 'Neuro/Synapses.md', name: 'Synapses' }] }
    ])
    expect(notes.tree()).toMatchObject([{ path: 'Neuro', children: [{ kind: 'folder', path: 'Neuro/attachments' }, { kind: 'note' }] }])
  })

  it('leaves out only the image folders that nothing is filed in', () => {
    for (const folder of ['Neuro', 'Bio']) {
      notes.createNote(folder, 'Synapses')
      notes.saveImage(`${folder}/Synapses.md`, 'image/png', new Uint8Array([1]))
    }
    expect(notes.treeWithoutImageFolders(['Neuro', 'Neuro/attachments'])).toMatchObject([
      { path: 'Bio', children: [{ path: 'Bio/Synapses.md' }] },
      { path: 'Neuro', children: [{ path: 'Neuro/attachments' }, { path: 'Neuro/Synapses.md' }] }
    ])
  })

  it.each(['Reading.md', 'Slides.pdf'])('keeps a folder named attachments in the tree when it also holds %s', (file) => {
    notes.saveImage('Inbox.md', 'image/png', new Uint8Array([1]))
    writeFileSync(join(root, 'attachments', file), '')
    expect(notes.treeWithoutImageFolders([])).toMatchObject([{ kind: 'folder', path: 'attachments' }])
  })

  it('keeps an empty folder named attachments in the tree', () => {
    notes.createFolder('', 'attachments')
    expect(notes.treeWithoutImageFolders([])).toMatchObject([{ kind: 'folder', path: 'attachments' }])
  })

  it('resolves an address beside a note, inside the notes folder only', () => {
    expect(resolveNotePath('Neuro/Synapses.md', 'attachments/a.png')).toBe('Neuro/attachments/a.png')
    expect(resolveNotePath('Neuro/Synapses.md', '../shared/a.png')).toBe('shared/a.png')
    expect(resolveNotePath('Synapses.md', '../a.png')).toBeNull()
  })
})

describe('note paths', () => {
  it('counts words, also with apostrophes and in other scripts', () => {
    expect(wordCount("It's a well-known fact: Größe zählt.")).toBe(6)
    expect(wordCount('  ')).toBe(0)
  })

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

describe('files in the notes folder', () => {
  it('copies files into a folder, numbering a taken name, and lists the ones that are not notes', () => {
    notes.createFolder('', 'Spanish')
    notes.createNote('Spanish', 'Verbs')
    const outside = join(root, '..', 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'Week 1.pdf'), 'pdf')
    expect(notes.addFiles('Spanish', [join(outside, 'Week 1.pdf'), join(outside, 'Week 1.pdf')])).toEqual(['Spanish/Week 1.pdf', 'Spanish/Week 1 2.pdf'])
    expect(notes.files('Spanish')).toEqual([
      { path: 'Spanish/Week 1 2.pdf', name: 'Week 1 2.pdf', bytes: 3 },
      { path: 'Spanish/Week 1.pdf', name: 'Week 1.pdf', bytes: 3 }
    ])
    expect(notes.files('Missing')).toEqual([])
  })
})

describe('dropped files', () => {
  it('writes a dropped file into a folder under its own name, numbering a taken one', () => {
    expect(notes.saveFile('Slides', 'Week 1.pdf', new Uint8Array([1, 2]))).toBe('Slides/Week 1.pdf')
    expect(notes.saveFile('Slides', '../Week 1.pdf', new Uint8Array([3]))).toBe('Slides/Week 1 2.pdf')
    expect(readFileSync(join(root, 'Slides/Week 1 2.pdf'))).toEqual(Buffer.from([3]))
  })
})

describe('files in folders inside a folder', () => {
  it('lists the files of the folders inside too, by path', () => {
    notes.saveFile('Spanish', 'a.pdf', new Uint8Array([1]))
    notes.saveFile('Spanish/Week 1', 'b.pdf', new Uint8Array([1]))
    expect(notes.files('Spanish').map((f) => f.path)).toEqual(['Spanish/a.pdf', 'Spanish/Week 1/b.pdf'])
  })
})

describe('a note’s dates', () => {
  it('tells when the note was changed, and made where the system keeps it', () => {
    const path = notes.createNote('', 'Week 1')
    const changed = new Date(2026, 10, 20, 14, 32)
    utimesSync(join(root, path), changed, changed)
    const { created, modified } = notes.dates(path)
    expect(modified).toBe(changed.getTime())
    expect(created === null || created > 0).toBe(true)
  })

  it('says today and yesterday with the time, and a date before that', () => {
    const now = new Date(2026, 10, 20, 18, 0).getTime()
    expect(noteDate(new Date(2026, 10, 20, 14, 32).getTime(), now, 'en-GB')).toBe('today, 14:32')
    expect(noteDate(new Date(2026, 10, 19, 9, 5).getTime(), now, 'en-GB')).toBe('yesterday, 09:05')
    expect(noteDate(new Date(2026, 10, 12, 9, 0).getTime(), now, 'en-GB')).toBe('12 Nov 2026')
  })
})

describe('files that arrive as a stream', () => {
  it('writes them without holding them in memory, numbering a taken name', async () => {
    expect(await notes.saveStream('Slides', 'Week 1.pdf', Readable.from([Buffer.from([1, 2]), Buffer.from([3])]))).toBe('Slides/Week 1.pdf')
    expect(await notes.saveStream('Slides', '../Week 1.pdf', Readable.from([Buffer.from([9])]))).toBe('Slides/Week 1 2.pdf')
    expect(readFileSync(join(root, 'Slides/Week 1.pdf'))).toEqual(Buffer.from([1, 2, 3]))
  })

  it('removes a file that broke off half way', async () => {
    const broken = new Readable({ read() { this.destroy(new Error('connection lost')) } })
    await expect(notes.saveStream('Slides', 'half.pdf', broken)).rejects.toThrow('connection lost')
    expect(existsSync(join(root, 'Slides/half.pdf'))).toBe(false)
  })
})

describe('names that work on Windows too', () => {
  it('refuses a name Windows keeps for devices, and one ending in a dot', () => {
    expect(() => notes.createFolder('', 'NUL')).toThrow('Windows keeps')
    expect(() => notes.createNote('', 'com1.txt')).toThrow('Windows keeps')
    expect(() => notes.createFolder('', 'Week 1.')).toThrow('end with a dot')
    expect(notes.createFolder('', 'Console')).toBe('Console')
  })
})

describe.skipIf(process.platform === 'win32')('links on disk out of the notes folder', () => {
  let outside: string

  beforeEach(() => {
    notes.tree()
    outside = join(root, '..', 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret.md'), 'secret')
  })

  it('refuses a note that is a link to a file outside', () => {
    symlinkSync(join(outside, 'secret.md'), join(root, 'Shared.md'))
    expect(() => notes.read('Shared.md')).toThrow('Not a path in the notes folder')
    expect(() => notes.write('Shared.md', 'changed')).toThrow('Not a path in the notes folder')
    expect(readFileSync(join(outside, 'secret.md'), 'utf8')).toBe('secret')
  })

  it('refuses paths through a linked folder outside', () => {
    symlinkSync(outside, join(root, 'Linked'))
    expect(() => notes.read('Linked/secret.md')).toThrow('Not a path in the notes folder')
    expect(() => notes.absolute('Linked/new.md')).toThrow('Not a path in the notes folder')
  })

  it('refuses a link that points nowhere yet', () => {
    symlinkSync(join(outside, 'later.md'), join(root, 'Later.md'))
    expect(() => notes.absolute('Later.md')).toThrow('Not a path in the notes folder')
  })

  it('works in a notes folder that is itself reached through a link', () => {
    const linkedRoot = join(root, '..', 'linked-root')
    symlinkSync(root, linkedRoot)
    const linked = new Notes(linkedRoot)
    linked.createNote('', 'Inside')
    linked.write('Inside.md', 'hello')
    expect(linked.read('Inside.md')).toBe('hello')
  })

  it('allows a link to another place inside the notes folder', () => {
    notes.createFolder('', 'Real')
    symlinkSync(join(root, 'Real'), join(root, 'Alias'))
    expect(notes.absolute('Alias/new.md')).toBe(join(root, 'Alias', 'new.md'))
  })
})

it('leaves out a first heading that only repeats the name of the note', () => {
  expect(withoutTitle('# Dijkstra\n\nShortest paths', 'Dijkstra')).toBe('\nShortest paths')
  expect(withoutTitle('\n#  **dijkstra**', 'Dijkstra')).toBe('')
  expect(withoutTitle('# Dijkstra\r\nShortest paths\r\n', 'Dijkstra')).toBe('Shortest paths\r\n')
  for (const kept of ['# Paths\ntext', '## Dijkstra\ntext', 'Dijkstra\ntext', 'text\n# Dijkstra']) expect(withoutTitle(kept, 'Dijkstra')).toBe(kept)
})

it('gives the text of a note on one line, without its Markdown', () => {
  expect(noteExcerpt('## Idea\n\n- see **this** and [[A|that]]\n\n> quoted')).toBe('Idea see this and that quoted')
})
