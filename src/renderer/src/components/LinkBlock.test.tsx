// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setMediaBase } from '../../../shared/api'
import { LinkBlock } from './LinkBlock'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
const openExternal = vi.fn(() => Promise.resolve())

beforeEach(() => {
  window.api = { openExternal } as unknown as typeof window.api
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  openExternal.mockClear()
})

const show = (props: Partial<Parameters<typeof LinkBlock>[0]>): void =>
  act(() => root.render(<LinkBlock url="" title="" embed editing={false} onChange={() => {}} {...props} />))

it('plays a YouTube video through the app’s local player page, which gives YouTube the referrer it needs', () => {
  setMediaBase('http://127.0.0.1:4000/token')
  show({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90', title: 'Lecture 1' })
  const frame = host.querySelector('iframe')!
  // from `localhost`: YouTube refuses some videos for an embedder whose referrer is an IP address
  expect(frame.getAttribute('src')).toBe('http://localhost:4000/token/player/youtube/dQw4w9WgXcQ?start=90')
  expect(frame.getAttribute('title')).toBe('Lecture 1')
})

it('plays a Vimeo video from its own player', () => {
  show({ url: 'https://vimeo.com/76979871' })
  expect(host.querySelector('iframe')!.getAttribute('src')).toBe('https://player.vimeo.com/video/76979871')
})

it('shows a link that opens in the browser when it is not embedded', () => {
  show({ url: 'example.org/notes', embed: false })
  expect(host.querySelector('iframe')).toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('button')!.click())
  expect(openExternal).toHaveBeenCalledWith('https://example.org/notes')
})

it('shows an http page as a card, since the window only frames https pages', () => {
  show({ url: 'http://example.com', embed: true })
  expect(host.querySelector('iframe')).toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('button')!.click())
  expect(openExternal).toHaveBeenCalledWith('http://example.com/')
})

it('never loads something that is not a web address', () => {
  show({ url: 'javascript:alert(1)' })
  expect(host.querySelector('iframe')).toBeNull()
  expect(host.querySelector('button')).toBeNull()
})

it('asks for the address while it is edited, and loads nothing meanwhile', () => {
  const onChange = vi.fn()
  show({ url: 'https://youtu.be/dQw4w9WgXcQ', editing: true, onChange })
  expect(host.querySelector('iframe')).toBeNull()
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Web address"]')!.value).toBe('https://youtu.be/dQw4w9WgXcQ')
})
