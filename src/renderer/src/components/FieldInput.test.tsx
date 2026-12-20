// @vitest-environment happy-dom
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { $getRoot, type LexicalEditor } from 'lexical'
import { describe, expect, it, vi } from 'vitest'
import { FieldInput } from './FieldInput'
import { Modal } from './Modal'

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

  it('closes an open panel on Escape before the dialog around it', () => {
    const el = document.body.appendChild(document.createElement('div'))
    const root = createRoot(el)
    const onClose = vi.fn()
    act(() =>
      root.render(
        <Modal title="Edit" onClose={onClose}>
          <FieldInput label="Front" value="" onChange={() => {}} notify={() => {}} />
        </Modal>
      )
    )
    const escape = (): void =>
      act(() => {
        document.querySelector('.modal [contenteditable]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
    act(() => document.querySelector<HTMLElement>('.tool-menu-button')!.click())
    expect(document.querySelector('.tool-panel')).not.toBeNull()
    escape()
    expect(document.querySelector('.tool-panel')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    escape()
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => root.unmount())
  })
})

describe('FieldInput focus', () => {
  const setup = async (autoFocus: boolean) => {
    const el = document.createElement('div')
    document.body.append(el)
    const root = createRoot(el)
    const render = (back: string): Promise<void> =>
      act(async () => {
        root.render(
          <>
            <FieldInput label="Front" value="a question" onChange={() => {}} notify={() => {}} autoFocus={autoFocus} />
            <FieldInput label="Back" value={back} onChange={() => {}} notify={() => {}} />
          </>
        )
        await Promise.resolve()
      })
    await render('an answer')
    const fields = [...el.querySelectorAll('[contenteditable="true"]')]
    return {
      render,
      close: () => {
        act(() => root.unmount())
        el.remove()
      },
      focused: () => fields.indexOf(document.activeElement!),
      // browsers move the focus along with the selection, happy-dom does not
      selected: () => fields.findIndex((field) => field.contains(document.getSelection()!.anchorNode))
    }
  }

  it('starts in the field with autoFocus and stays there when another field gets a value', async () => {
    const { render, close, focused, selected } = await setup(true)
    expect([focused(), selected()]).toEqual([0, 0])
    await render('another answer')
    expect([focused(), selected()]).toEqual([0, 0])
    close()
  })

  it('does not take the selection without autoFocus', async () => {
    const { close, selected } = await setup(false)
    expect(selected()).toBe(-1)
    close()
  })
})
