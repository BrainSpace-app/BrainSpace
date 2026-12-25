// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CardContent } from './CardContent'
import { SendToDeckDialog, SendToNoteDialog } from './PdfReferenceDialogs'
import { clearPdfClipboard, copyPdfSnippet, matchPdfClipboard } from '../pdfClipboard'
import { onOpenPdfReference } from '../pdfSession'
import { setOpenNote } from '../noteSession'
import { contentTree } from '../../../shared/folders'
import type { BrainSpaceApi, DeckInfo } from '../../../shared/api'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const makeDeck = (id: number, name: string, folderPath: string | null): DeckInfo => ({
  id,
  name,
  parentId: null,
  folderPath,
  path: name,
  depth: 0,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 0, learning: 0, review: 0 },
  total: 0
})

let apiMock: Partial<BrainSpaceApi>
let root: Root
let host: HTMLElement

function mount(element: ReactElement): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root.render(element)
  })
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

const findByText = (text: string): HTMLElement => {
  const el =
    [...document.body.querySelectorAll<HTMLElement>('button')].find((node) => node.textContent?.trim() === text) ??
    [...document.body.querySelectorAll<HTMLElement>('*')].find((node) => node.textContent?.trim() === text && node.children.length === 0)
  if (!el) throw new Error(`Could not find text "${text}"`)
  return el
}

beforeEach(() => {
  apiMock = {
    settings: vi.fn().mockResolvedValue({}),
    setSetting: vi.fn().mockResolvedValue(undefined),
    noteTree: vi.fn().mockResolvedValue([
      { kind: 'note', path: 'General.md', name: 'General' },
      {
        kind: 'folder',
        path: 'Biology',
        name: 'Biology',
        children: [{ kind: 'note', path: 'Biology/Lecture Notes.md', name: 'Lecture Notes' }]
      }
    ]),
    readNote: vi.fn().mockResolvedValue('# Notes\n'),
    writeNote: vi.fn().mockResolvedValue(undefined),
    addCard: vi.fn().mockResolvedValue({ id: 9, front: '', back: '' }),
    copyText: vi.fn().mockResolvedValue(undefined)
  }
  clearPdfClipboard()
  window.api = apiMock as BrainSpaceApi
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  vi.restoreAllMocks()
})

describe('PDFs in Folder Spaces', () => {
  it('places PDFs inside their folder in the unified contentTree', () => {
    const tree = contentTree(
      [makeDeck(1, 'Bio Deck', 'Biology')],
      [{ kind: 'folder', path: 'Biology', name: 'Biology', children: [] }],
      [{ kind: 'pdf', path: 'Biology/Week 1.pdf', name: 'Week 1' }]
    )
    expect(tree).toHaveLength(1)
    expect(tree[0].kind).toBe('folder')
    if (tree[0].kind === 'folder') {
      expect(tree[0].children.map((c) => c.kind)).toEqual(['deck', 'pdf'])
    }
  })

  it('defaults to a note in the same space/folder when adding a PDF reference', async () => {
    const onClose = vi.fn()
    mount(
      <SendToNoteDialog
        payload={{
          pdfPath: 'Biology/Week 1.pdf',
          page: 3,
          annotationId: 'ann-1',
          quote: 'Mitochondria generate ATP.',
          comment: 'Core concept',
          image: null
        }}
        onClose={onClose}
        onOpenNote={() => {}}
        notify={() => {}}
      />
    )
    await flush()

    act(() => {
      findByText('Add to note').click()
    })
    await flush()
    expect(apiMock.writeNote).toHaveBeenCalledWith(
      'Biology/Lecture Notes.md',
      '# Notes\n\n> Mitochondria generate ATP.\n\nCore concept\n\n[[pdf:Biology/Week 1.pdf#page=3&ann=ann-1|Week 1 · p. 3]]\n',
      '# Notes\n'
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('makes no new note for a reference while the open note cannot be saved', async () => {
    apiMock.createNote = vi.fn().mockResolvedValue('Biology/Week 1 Notes.md')
    const notify = vi.fn()
    const close = setOpenNote({ save: () => Promise.reject(new Error('“A” could not be saved, so nothing was changed.')), reread: () => Promise.resolve() })
    try {
      mount(
        <SendToNoteDialog
          payload={{ pdfPath: 'Biology/Week 1.pdf', page: 3, annotationId: null, quote: 'Quote', comment: '', image: null }}
          onClose={() => {}}
          onOpenNote={() => {}}
          notify={notify}
        />
      )
      await flush()
      act(() => findByText('New note').click())
      act(() => findByText('Add to note').click())
      await flush()
      expect(notify).toHaveBeenCalledWith(expect.stringContaining('could not be saved'), 'error')
      expect(apiMock.createNote).not.toHaveBeenCalled()
    } finally {
      close()
    }
  })

  it('defaults to a deck in the same space/folder and supports swapping sides', async () => {
    const onAdded = vi.fn()
    const onClose = vi.fn()
    const onRemember = vi.fn()
    mount(
      <SendToDeckDialog
        payload={{
          pdfPath: 'Biology/Week 1.pdf',
          page: 5,
          annotationId: 'ann-2',
          quote: 'ATP synthase uses the proton gradient.',
          comment: 'What drives ATP synthase?',
          image: null
        }}
        decks={[makeDeck(1, 'Unfiled', null), makeDeck(2, 'Biology Cards', 'Biology')]}
        defaultTags="bio"
        onRemember={onRemember}
        onClose={onClose}
        onAdded={onAdded}
        notify={() => {}}
      />
    )
    await flush()

    act(() => {
      findByText('Swap sides').click()
    })
    act(() => {
      findByText('Add card').click()
    })
    await flush()
    expect(apiMock.addCard).toHaveBeenCalledWith({
      deckId: 2,
      front: '<p>ATP synthase uses the proton gradient.</p>',
      back: '<p>What drives ATP synthase?</p><p><span data-pdf-ref="pdf:Biology/Week 1.pdf#page=5&amp;ann=ann-2">Week 1 · p. 5</span></p>',
      tags: 'bio'
    })
    expect(onRemember).toHaveBeenCalledWith(2, 'bio')
    expect(onAdded).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('opens the PDF at the exact page and annotation when clicking a reference in CardContent', () => {
    const refs: unknown[] = []
    const stop = onOpenPdfReference((ref) => refs.push(ref))
    mount(
      <CardContent
        side="back"
        content='<p>Answer</p><p><span data-pdf-ref="pdf:Biology/Week 1.pdf#page=5&amp;ann=ann-2">Week 1 · p. 5</span></p>'
      />
    )
    act(() => {
      findByText('Week 1 · p. 5').click()
    })
    stop()
    expect(refs).toEqual([{ path: 'Biology/Week 1.pdf', page: 5, annotationId: 'ann-2' }])
  })

  it('copies both the cropped image and reference to clipboard and matches on paste', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71])
    const copied = await copyPdfSnippet({
      pdfPath: 'Biology/Week 1.pdf',
      page: 4,
      annotationId: 'ann-9',
      quote: 'Krebs cycle',
      comment: 'Occurs in matrix',
      image: { bytes, base64: 'iVBORw==' }
    })

    expect(apiMock.copyText).toHaveBeenCalledWith(copied.plainText)
    expect(matchPdfClipboard(copied.plainText)).toEqual(copied)
    expect(matchPdfClipboard(copied.wikiLink)?.image?.bytes).toEqual(bytes)
    expect(matchPdfClipboard('unrelated text')).toBeNull()
  })
})
