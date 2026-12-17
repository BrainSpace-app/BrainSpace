import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

const script = join(import.meta.dirname, 'check-agent-rules.mjs')
let repo

const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
const commit = (files, message) => {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text)
  git('add', '-A')
  git('commit', '-q', '-m', message)
}
const check = () => spawnSync(process.execPath, [script, '--base', 'base'], { cwd: repo, encoding: 'utf8' })

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'agent-rules-'))
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'Test')
  commit({ 'study.ts': '// an old comment stays\nexport const due = 1\n' }, 'feat: start')
  git('branch', 'base')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

it('passes a change that adds code, tool directives and markdown prose', () => {
  commit(
    {
      'study.ts': '// an old comment stays\nexport const due = 1\n// eslint-disable-next-line no-console\nconsole.log(due)\n',
      'notes.md': '# Notes\n// not code\n'
    },
    'fix(study): log the due count'
  )
  const result = check()
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
})

it('fails on an added line, block or JSX comment, naming the file and line', () => {
  commit({ 'study.ts': '// an old comment stays\nexport const due = 1\n/** The cards left. */\nexport const left = 2\n' }, 'feat: count')
  commit({ 'view.tsx': 'export const V = () => (\n  <div>\n    {/* the list */}\n  </div>\n)\n', 'look.css': '.a { color: red; }\n/* why */\n' }, 'feat: view')
  const result = check()
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('study.ts:3: a comment was added: /** The cards left. */')
  expect(result.stderr).toContain('view.tsx:3: a comment was added')
  expect(result.stderr).toContain('look.css:2: a comment was added')
  expect(result.stderr).not.toContain('an old comment stays')
})

it('allows a comment marked as an approved exception until its date', () => {
  commit({ 'a.ts': '// agent-rules: allow until 2999-01-01 approved by @owner: WebKit bug 12345\nexport const a = 1\n' }, 'fix: a')
  expect(check().status).toBe(0)
  commit({ 'b.ts': '// agent-rules: allow until 2000-01-01 approved by @owner: expired\nexport const b = 1\n' }, 'fix: b')
  expect(check().stderr).toContain('b.ts:1: a comment was added')
})
