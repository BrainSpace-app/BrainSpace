import { describe, expect, it } from 'vitest'
import { errorText } from './smoke'

describe('errorText', () => {
  it('shows strings and errors as they are', () => {
    const error = new Error('broken')
    expect(errorText('plain')).toBe('plain')
    expect(errorText(error)).toBe(error.stack)
    error.stack = 'module code@index.js:1:1'
    expect(errorText(error)).toBe('Error: broken\nmodule code@index.js:1:1')
  })

  it('shows objects and values without JSON', () => {
    expect(errorText({ a: [1] })).toBe('{"a":[1]}')
    expect(errorText(undefined)).toBe('undefined')
    expect(errorText(Symbol('s'))).toBe('Symbol(s)')
  })

  it('shows circular objects and BigInts', () => {
    const circular: Record<string, unknown> = { name: 'loop' }
    circular.self = circular
    expect(errorText(circular)).toBe('{"name":"loop","self":"[seen above]"}')
    expect(errorText(1n)).toBe('1')
    expect(errorText({ big: 2n })).toBe('{"big":"2"}')
  })

  it('does not throw on values that throw', () => {
    const fail = (): never => {
      throw new Error('no')
    }
    expect(errorText({ toJSON: fail })).toBe('[object Object]')
    expect(errorText(Object.defineProperty({}, 'a', { enumerable: true, get: fail }))).toBe('[object Object]')
    expect(errorText({ toJSON: fail, toString: fail })).toBe('[a value that cannot be shown]')
    expect(errorText(Object.defineProperty(new Error(), 'stack', { get: fail }))).toBe('Error')
    expect(errorText(new Proxy({}, { getPrototypeOf: fail }))).toBe('[object Object]')
  })
})
