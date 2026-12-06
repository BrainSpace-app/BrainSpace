import { expect, it } from 'vitest'
import { checkImageAddress, downloadImage, readImage } from '../imageDownload'
import { MAX_IMAGE_BYTES } from '../media'

it('downloads only from the web, not from files or this computer or the local network', async () => {
  await expect(downloadImage('file:///etc/hosts')).rejects.toThrow('Only http and https')
  await expect(downloadImage('data:image/png;base64,AAAA')).rejects.toThrow('Only http and https')
  for (const address of ['http://127.0.0.1:3917/x.png', 'http://localhost/x.png', 'http://[::1]/x.png', 'http://[::ffff:127.0.0.1]/x.png', 'http://10.0.0.8/x.png', 'http://192.168.1.1/x.png', 'http://169.254.169.254/latest', 'http://0.0.0.0/x.png'])
    await expect(downloadImage(address), address).rejects.toThrow('local network')
  await expect(checkImageAddress(new URL('https://93.184.215.14/x.png'))).resolves.toBeUndefined()
})

it('takes only images, and stops reading at the size limit', async () => {
  await expect(readImage(new Response('<html>', { headers: { 'content-type': 'text/html' } }))).rejects.toThrow('Not an image: the address sent text/html')
  expect(await readImage(new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png; charset=binary' } }))).toEqual({ bytes: Buffer.from([1, 2, 3]), type: 'image/png' })
  await expect(readImage(new Response('x', { headers: { 'content-type': 'image/png', 'content-length': String(MAX_IMAGE_BYTES + 1) } }))).rejects.toThrow('larger than 50 MB')

  let sent = 0
  const endless = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      sent += 1 << 20
      controller.enqueue(new Uint8Array(1 << 20))
    }
  })
  await expect(readImage(new Response(endless, { headers: { 'content-type': 'image/png' } }))).rejects.toThrow('larger than 50 MB')
  expect(sent).toBeLessThan(MAX_IMAGE_BYTES + (4 << 20))
})
