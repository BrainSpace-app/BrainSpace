import { describe, expect, it } from 'vitest'
import { markdownText } from '../graphNotes'
import { graphNoteScope } from '../serviceHandlers'

describe('graph notes', () => {
  it('uses the visible Markdown text for names and embeddings', () => {
    const markdown = [
      '---', 'author: secret', '---', '# **Cells**', '- [membrane](https://hidden.example)', '- [[Bio/Nucleus#Heading|core]]',
      '![image](path/to/file.png)', '```python', 'division', '```'
    ].join('\n')
    expect(markdownText(markdown)).toBe('Cells membrane core division')
  })

  it('ignores invalid folders, single decks and disabled notes', () => {
    expect(graphNoteScope([], '../Bio')).toBeUndefined()
    expect(graphNoteScope([], 1)).toBeUndefined()
    expect(graphNoteScope(1, 'Bio')).toBeUndefined()
    expect(graphNoteScope(null, undefined, false)).toBeUndefined()
    expect(graphNoteScope(null, undefined)).toBe('')
    expect(graphNoteScope([1], 'Bio/Cells')).toBe('Bio/Cells')
  })
})
