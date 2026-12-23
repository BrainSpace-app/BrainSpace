import { describe, expect, it, vi } from 'vitest'
import { serverInfo } from '../server'
import { webdavFiles, webdavUrl } from '../webdav'

const messageOf = async (run: () => unknown): Promise<string> => {
  try {
    await run()
  } catch (e) {
    const { message, cause } = e as Error
    return cause instanceof Error ? `${message} ${cause.message}` : message
  }
  throw new Error('nothing was thrown')
}

describe('an address with credentials in it', () => {
  it.each(['https://ada:s3cret@example.org/dav', 'https://s3cret@example.org/dav', 'http://ada:s3cret@example.org/dav', 'ada:s3cret@example.org'])('is refused without repeating them: %s', async (address) => {
    const request = vi.fn<typeof fetch>()
    const messages = [await messageOf(() => webdavUrl(address)), await messageOf(() => webdavFiles({ url: address, user: 'ada', password: 's3cret', fetch: request })), await messageOf(() => serverInfo(address, request))]
    for (const message of messages) expect(message).not.toContain('s3cret')
    expect(request).not.toHaveBeenCalled()
  })
})
