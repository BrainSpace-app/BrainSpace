import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { hidingMessageContents, MESSAGE_ERRORS } from '../messageLogs'

const ELECTROBUN = join(process.cwd(), '.hutch/devkit/api/sdks/main/proc/native.ts')

function logged(...values: unknown[]): unknown[] {
  let written: unknown[] = []
  hidingMessageContents((...given) => (written = given))(...values)
  return written
}

function parseError(): Error {
  const error = new SyntaxError('JSON Parse error: Unexpected identifier "s3cret"\nat s3cret')
  error.stack = `${error.name}: ${error.message}\n    at drain (native.ts:1416:32)`
  return error
}

describe('errors about the messages of the window', () => {
  it.each(MESSAGE_ERRORS)('keep the contents out of the log: %s', (label) => {
    const error = parseError()
    const { name, message, stack } = error
    for (const detail of [error, { webviewId: 3, messagePreview: '{"password":"s3cret"}', error: { name, message, stack } }, { error }, 's3cret', { error: 's3cret' }]) {
      const text = inspect(logged(label, detail), { depth: null })
      expect(text).toContain(label)
      expect(text).not.toContain('s3cret')
    }
  })

  it('still tell the window, the kind of error and where it happened', () => {
    const text = inspect(logged(MESSAGE_ERRORS[0], { webviewId: 3, messagePreview: 'x', error: parseError() }), { depth: null })
    expect(text).toContain('webviewId: 3')
    expect(text).toContain('SyntaxError')
    expect(text).toContain('native.ts:1416:32')
  })

  it('leave every other message as it is', () => {
    const error = new Error('disk full')
    expect(logged('study reminder failed', error)).toEqual(['study reminder failed', error])
    expect(logged(error)).toEqual([error])
    expect(logged()).toEqual([])
  })

  it.skipIf(!existsSync(ELECTROBUN))('are the ones Electrobun writes', () => {
    const source = readFileSync(ELECTROBUN, 'utf8')
    for (const label of MESSAGE_ERRORS) expect(source).toContain(label)
    expect(source.match(/messagePreview/g)).toHaveLength(1)
  })
})
