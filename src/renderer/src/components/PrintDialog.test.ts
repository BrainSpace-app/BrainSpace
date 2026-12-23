// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { setMediaBase } from '../../../shared/api'
import { sheetPage } from './PrintDialog'

vi.mock('dompurify', () => ({ default: { addHook: () => {}, sanitize: (html: string) => html } }))

beforeEach(() => setMediaBase('http://127.0.0.1:4321/secret'))

function page(): { html: string; directive: (name: string) => string[] | undefined } {
  const html = sheetPage(document.createElement('div'), 'Deck')
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]
  const directives = policy.split('; ').map((line) => line.split(' '))
  return { html, directive: (name) => directives.find(([n]) => n === name)?.slice(1) }
}

it('gives the study sheet a policy that allows its own styles, fonts and images only', () => {
  const { html, directive } = page()
  expect(directive('default-src')).toEqual(["'none'"])
  expect(directive('style-src')).toEqual(["'unsafe-inline'"])
  expect(directive('font-src')).toEqual(['data:'])
  expect(directive('img-src')).toEqual(['data:', 'http://127.0.0.1:4321'])
  expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<style>'))
})

it('lets only the script of the print button run', async () => {
  const { html, directive } = page()
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).toContain('print()')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scripts[0])))
  expect(directive('script-src')).toEqual([`'sha256-${btoa(String.fromCharCode(...digest))}'`])
  expect(html).not.toMatch(/\son\w+=/)
})
