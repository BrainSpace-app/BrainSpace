import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { linuxLauncherScript } from './linuxLauncher.mjs'

describe.skipIf(process.platform === 'win32')('linuxLauncherScript', () => {
  let dir
  let nvidiaModule

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'brainspace launcher-'))
    nvidiaModule = join(dir, 'nvidia')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const writeScript = (path, text) => {
    writeFileSync(path, text)
    chmodSync(path, 0o755)
  }

  const start = (env = {}, args = []) => {
    writeScript(
      join(dir, 'launcher'),
      '#!/bin/sh\necho "shm=${WEBKIT_DMABUF_RENDERER_FORCE_SHM-unset}"\nfor arg in "$@"; do echo "arg=$arg"; done\n'
    )
    writeScript(join(dir, 'start'), linuxLauncherScript('$HERE/launcher', nvidiaModule))
    return execFileSync(join(dir, 'start'), args, { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).trim().split('\n')
  }

  it('hands frames over in shared memory when the NVIDIA driver is loaded', () => {
    mkdirSync(nvidiaModule)
    expect(start()).toEqual(['shm=1'])
  })

  it('leaves the renderer alone without the NVIDIA driver', () => {
    expect(start()).toEqual(['shm=unset'])
  })

  it.each([
    ['WEBKIT_DMABUF_RENDERER_FORCE_SHM', 'shm=0'],
    ['WEBKIT_DISABLE_DMABUF_RENDERER', 'shm=unset'],
    ['WEBKIT_DISABLE_COMPOSITING_MODE', 'shm=unset']
  ])('keeps a %s set by the user', (name, expected) => {
    mkdirSync(nvidiaModule)
    expect(start({ [name]: '0' })).toEqual([expected])
  })

  it('passes the arguments on unchanged', () => {
    expect(start({}, ['file:///my deck.bsdeck', 'b'])).toEqual(['shm=unset', 'arg=file:///my deck.bsdeck', 'arg=b'])
  })
})
