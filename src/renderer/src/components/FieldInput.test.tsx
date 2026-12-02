// @vitest-environment happy-dom
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { $getRoot, type LexicalEditor } from 'lexical'
import { describe, expect, it, vi } from 'vitest'
import { FieldInput } from './FieldInput'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('FieldInput toolbar', () => {
  it.each(['start', 'end', 'left', 'center', ''] as const)('shows a paragraph aligned %s', (format) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const el = document.createElement('div')
    document.body.append(el)
    const root = createRoot(el)
    const ref = createRef<LexicalEditor | null>() as { current: LexicalEditor | null }
    act(() => root.render(<FieldInput label="Front" value="<p>x</p>" onChange={() => {}} notify={() => {}} editorRef={ref} />))
    act(() => {
      ref.current!.update(() => {
        const p = $getRoot().getFirstChild() as never as { setFormat(f: string): void; selectEnd(): void }
        p.setFormat(format)
        p.selectEnd()
      }, { discrete: true })
    })
    expect(el.querySelector('.editor-toolbar')).not.toBeNull()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})
