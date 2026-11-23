import { describe, expect, it } from 'vitest'
import { within } from '../secrets'

describe('the keychain', () => {
  it('gives up on a call that does not answer', async () => {
    await expect(within(new Promise(() => {}), 10)).rejects.toThrow(/did not answer/)
    await expect(within(Promise.resolve('value'), 1000)).resolves.toBe('value')
  })
})
