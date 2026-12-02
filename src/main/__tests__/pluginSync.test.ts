import { describe, expect, it } from 'vitest'
import { FileExists } from '../../sync/files'
import { checkSyncPath, MAX_SYNC_FILE_BYTES, pluginFiles, type SyncTargetOp } from '../pluginSync'

type Answer = (op: SyncTargetOp, args: Record<string, unknown>) => unknown

function fake(answer: Answer) {
  const calls: { op: SyncTargetOp; args: Record<string, unknown> }[] = []
  const files = pluginFiles({
    name: '“Disk” (Fake)',
    call: (op, args) => {
      calls.push({ op, args })
      try {
        return Promise.resolve(answer(op, args))
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)))
      }
    }
  })
  return { files, calls }
}

const b64 = (text: string): string => Buffer.from(text).toString('base64')

describe('checkSyncPath', () => {
  it('accepts relative paths with / and refuses everything else', () => {
    expect(checkSyncPath('docs/a/1.yupd')).toBe('docs/a/1.yupd')
    for (const bad of ['', '/abs', '../x', 'a/../b', 'a\\b', 'a//b', './a', 'a/', 'C:/x', 'a\0b', 'x'.repeat(513), 5, null]) {
      expect(() => checkSyncPath(bad)).toThrow('not a path inside the sync target')
    }
  })
})

describe('the files of a plug-in target', () => {
  it('lists the names directly below a folder, from a listing that goes deeper', async () => {
    const { files, calls } = fake(() => [
      { path: 'docs/a/dev/1.yupd', size: 1, modified: 1 },
      { path: 'docs/a/dev/2.yupd', size: 1, modified: 1 },
      { path: 'docs/a/keys/k.key', size: 1, modified: 1 },
      { path: 'docs/b', size: 1, modified: 1 }
    ])
    expect((await files.list('docs')).sort()).toEqual(['a', 'b'])
    expect(calls[0]).toEqual({ op: 'list', args: { prefix: 'docs/' } })
    await files.list('')
    expect(calls[1].args).toEqual({ prefix: '' })
  })

  it('refuses a listing that is not a list, has bad entries, or lists outside the folder', async () => {
    for (const answer of [{}, null, [{ path: 'docs/x', size: -1, modified: 0 }], [{ path: '../x', size: 1, modified: 0 }], [{ path: 'other/x', size: 1, modified: 0 }], [{ path: 'docs/', size: 1, modified: 0 }]]) {
      await expect(fake(() => answer).files.list('docs')).rejects.toThrow('The sync target “Disk” (Fake) failed when listing a folder')
    }
    await expect(fake(() => []).files.list('../x')).rejects.toThrow('not a path')
  })

  it('reads a file, and null when it does not exist', async () => {
    const { files, calls } = fake((op, args) => (args.path === 'there' ? { base64: b64('hi') } : { base64: null }))
    expect(new TextDecoder().decode((await files.read('there'))!)).toBe('hi')
    expect(await files.read('gone')).toBeNull()
    expect(calls[0]).toEqual({ op: 'read', args: { path: 'there' } })
  })

  it('refuses a read that is not valid base64, too large, or not an object', async () => {
    for (const answer of [{ base64: 'a*b=' }, { base64: 'abc' }, { base64: 5 }, 'text', null, [], { base64: 'A'.repeat(4 * Math.ceil((MAX_SYNC_FILE_BYTES + 3) / 3)) }]) {
      await expect(fake(() => answer).files.read('f')).rejects.toThrow('failed when reading a file')
    }
  })

  it('writes the file as base64, and refuses to replace one unless told to', async () => {
    const store = new Map<string, string>()
    const { files, calls } = fake((op, args) => {
      if (op === 'write') store.set(args.path as string, args.base64 as string)
      return op === 'read' ? { base64: store.get(args.path as string) ?? null } : {}
    })
    await files.write('f', new TextEncoder().encode('one'))
    expect(store.get('f')).toBe(b64('one'))
    await expect(files.write('f', new TextEncoder().encode('two'))).rejects.toBeInstanceOf(FileExists)
    expect(store.get('f')).toBe(b64('one'))
    await files.write('f', new TextEncoder().encode('two'), { replace: true })
    expect(store.get('f')).toBe(b64('two'))
    expect(calls.filter((c) => c.op === 'write')).toHaveLength(2)
  })

  it('refuses a file over the size cap without calling the plug-in', async () => {
    const { files, calls } = fake(() => ({}))
    await expect(files.write('big', new Uint8Array(MAX_SYNC_FILE_BYTES + 1), { replace: true })).rejects.toThrow('larger than 64 MB')
    expect(calls).toEqual([])
  })

  it('removes a file, and refuses a bad path before calling', async () => {
    const { files, calls } = fake(() => null)
    await files.remove('f')
    expect(calls).toEqual([{ op: 'delete', args: { path: 'f' } }])
    await expect(files.remove('../f')).rejects.toThrow('not a path')
    await expect(files.write('/f', new Uint8Array(), { replace: true })).rejects.toThrow('not a path')
    expect(calls).toHaveLength(1)
  })

  it('turns a failure and a bad answer to a write or delete into an error that names the target', async () => {
    const failing = fake(() => {
      throw new Error('bucket is full')
    })
    await expect(failing.files.write('f', new Uint8Array(), { replace: true })).rejects.toThrow('The sync target “Disk” (Fake) failed when writing a file: bucket is full')
    await expect(failing.files.remove('f')).rejects.toThrow('failed when removing a file: bucket is full')
    await expect(fake(() => 'ok').files.remove('f')).rejects.toThrow('something the app cannot use')
  })
})
