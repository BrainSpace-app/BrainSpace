#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const CODE_FILE = /\.(ts|tsx|js|mjs|cjs|css|swift)$/
const COMMENT_START = /^\s*(\/\/|\/\*|\*\/|\*(\s|$)|\{\s*\/\*)/
const TOOL_DIRECTIVE =
  /^\s*(\/\/|\/\*|\{\s*\/\*)\s*(eslint-|@ts-(expect-error|ignore|nocheck)|@vitest-environment|prettier-ignore|global\s|<reference\s|swiftlint:)/
const EXCEPTION = /agent-rules: allow until (\d{4}-\d{2}-\d{2}) approved by @\S+: \S/

function addedComments(diff, today) {
  const found = []
  let file = null
  let line = 0
  for (const text of diff.split('\n')) {
    const header = /^\+\+\+ (?:b\/)?(.+)$/.exec(text)
    if (header) {
      file = CODE_FILE.test(header[1]) ? header[1] : null
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text)
    if (hunk) {
      line = Number(hunk[1])
      continue
    }
    if (text.startsWith('+')) {
      const added = text.slice(1)
      const exception = EXCEPTION.exec(added)
      const allowed = TOOL_DIRECTIVE.test(added) || (exception !== null && exception[1] >= today)
      if (file && COMMENT_START.test(added) && !allowed) found.push({ file, line, text: added.trim() })
      line++
    } else if (!text.startsWith('-')) line++
  }
  return found
}

const { values } = parseArgs({ options: { base: { type: 'string', default: 'origin/main' } } })
const diff = execFileSync('git', ['diff', '--unified=0', '--no-color', `${values.base}...HEAD`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
const found = addedComments(diff, new Date().toISOString().slice(0, 10))
for (const { file, line, text } of found) console.error(`${file}:${line}: a comment was added: ${text}`)
if (found.length > 0) {
  console.error(
    `\nAGENTS.md allows no comments. Name things so the code explains itself, and put the reason in the commit message or the pull request. Tool directives (eslint-disable, @ts-expect-error) are allowed; a rare exception reads "agent-rules: allow until YYYY-MM-DD approved by @someone: <reason>".`
  )
  process.exitCode = 1
}
