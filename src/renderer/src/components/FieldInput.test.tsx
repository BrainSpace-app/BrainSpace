// @vitest-environment happy-dom
import { act, createRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { $getRoot, $getSelection, type LexicalEditor, type TextNode } from 'lexical'
import { describe, expect, it, vi } from 'vitest'
import { FieldInput } from './FieldInput'
import { Modal } from './Modal'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'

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
    act(() => root.unmount())
    el.remove()
  })
})

describe('FieldInput toolbar menus', () => {
  const settle = (): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, 20))))
  const press = async (key: string): Promise<void> => {
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
    await settle()
  }
  const menu = (): HTMLElement | null => document.querySelector('[role="menu"]')
  const trigger = (title: string): HTMLElement => document.querySelector<HTMLElement>(`.tool-menu-button[title^="${title}"]`)!
  const focused = (): string => document.activeElement!.getAttribute('title') || document.activeElement!.textContent

  const setup = async (surround: (field: ReactNode) => ReactNode) => {
    const el = document.body.appendChild(document.createElement('div'))
    const root = createRoot(el)
    const onChange = vi.fn()
    const ref = createRef<LexicalEditor | null>() as { current: LexicalEditor | null }
    act(() => root.render(surround(<FieldInput label="Front" value="hello world" onChange={onChange} notify={() => {}} editorRef={ref} />)))
    const input = document.querySelector<HTMLElement>('[contenteditable="true"]')!
    act(() => {
      input.focus()
      ref.current!.update(() => void ($getRoot().getFirstDescendant() as TextNode).select(0, 5), { discrete: true })
    })
    await settle()
    return {
      input,
      onChange,
      selected: () => ref.current!.read(() => $getSelection()?.getTextContent()),
      unmount: () => {
        act(() => root.unmount())
        el.remove()
      }
    }
  }

  const onClose = vi.fn()
  const surroundings: [string, (field: ReactNode) => ReactNode][] = [
    ['the page', (field) => field],
    ['a Modal', (field) => <Modal title="Edit" onClose={onClose}>{field}</Modal>],
    [
      'a shadcn Dialog',
      (field) => (
        <Dialog open onOpenChange={onClose}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Edit</DialogTitle>
            {field}
          </DialogContent>
        </Dialog>
      )
    ]
  ]

  it('is one Tab stop, with the arrow keys moving between its buttons', async () => {
    const { unmount } = await setup((field) => field)
    const toolbar = document.querySelector<HTMLElement>('[role="toolbar"]')!
    const tabStops = (): (string | null)[] => [...toolbar.querySelectorAll('button')].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute('title'))
    act(() => toolbar.focus())
    expect(focused()).toBe('Paragraph style')
    expect(tabStops()).toEqual(['Paragraph style'])
    await press('ArrowRight')
    expect(focused()).toMatch(/^Bold/)
    expect(tabStops()).toEqual([focused()])
    await press('ArrowLeft')
    await press('ArrowLeft')
    expect(focused()).toBe("Show and edit the field's HTML")
    unmount()
  })

  describe.each(surroundings)('in %s', (_, surround) => {
    it('opens, moves and chooses with the keyboard, for the text that was selected', async () => {
      const { input, onChange, selected, unmount } = await setup(surround)
      const button = trigger('Text and')
      expect([button.getAttribute('aria-haspopup'), button.getAttribute('aria-expanded')]).toEqual(['menu', 'false'])
      act(() => button.focus())
      await press('Enter')
      expect(button.getAttribute('aria-expanded')).toBe('true')
      expect(focused()).toBe('Default')
      await press('ArrowRight')
      await press('ArrowDown')
      await press('ArrowLeft')
      expect(focused()).toBe('Red')
      await press('Enter')
      expect(menu()).toBeNull()
      expect(onChange.mock.lastCall![0]).toMatch(/^<span style="color: [^"]+">hello<\/span> world$/)
      expect(document.activeElement).toBe(input)
      expect(selected()).toBe('hello')
      unmount()
    })

    it('closes only the menu on Escape and goes back to where it was opened from', async () => {
      onClose.mockClear()
      const { input, selected, unmount } = await setup(surround)
      const button = trigger('Lists')
      act(() => void button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true })))
      await settle()
      expect(menu()).not.toBeNull()
      await press('Escape')
      expect(menu()).toBeNull()
      expect(document.activeElement).toBe(input)
      act(() => button.focus())
      await press('ArrowDown')
      expect(focused()).toContain('Bulleted list')
      await press('Escape')
      expect(menu()).toBeNull()
      expect(document.activeElement).toBe(button)
      expect(selected()).toBe('hello')
      expect(onClose).not.toHaveBeenCalled()
      unmount()
    })

    it('goes back to the editor after switching from one open menu to another', async () => {
      const { input, selected, unmount } = await setup(surround)
      const click = async (button: HTMLElement): Promise<void> => {
        act(() => void button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true })))
        await settle()
      }
      const alignment = trigger('Alignment')
      for (const close of [() => press('Escape'), () => click(alignment)]) {
        await click(trigger('Lists'))
        await click(alignment)
        expect(alignment.getAttribute('aria-expanded')).toBe('true')
        await close()
        expect(menu()).toBeNull()
        expect(document.activeElement).toBe(input)
        expect(selected()).toBe('hello')
      }
      unmount()
    })
  })

  it('stays open for several formats and shows which are on', async () => {
    const { input, onChange, unmount } = await setup(surroundings[1][1])
    act(() => trigger('Strikethrough').focus())
    await press('Enter')
    await press('Enter')
    expect(document.activeElement!.getAttribute('aria-checked')).toBe('true')
    await press('ArrowRight')
    await press('Enter')
    expect(focused()).toBe('Highlight')
    expect(onChange.mock.lastCall![0]).toBe('<s><mark>hello</mark></s> world')
    await press('Escape')
    expect(document.activeElement).toBe(input)
    unmount()
  })

  it('opens the formula dialog with the selected text and leaves the focus there', async () => {
    const { unmount } = await setup(surroundings[1][1])
    act(() => trigger('Insert').focus())
    await press('Enter')
    for (let i = 0; i < 3; i++) await press('ArrowDown')
    await press('Enter')
    expect(menu()).toBeNull()
    expect((document.activeElement as HTMLTextAreaElement).value).toBe('hello')
    unmount()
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
