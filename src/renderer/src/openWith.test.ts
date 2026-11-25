import { expect, it } from 'vitest'
import { openWithType, readOpenWith, typeLabel } from './openWith'

it('remembers apps for folders, for files by their last extension, and by name for files without one', () => {
  expect(openWithType('Course/Exercise_1', true)).toBe('folder')
  expect(openWithType('Course/Exercise_1/VirtualSensor.H', false)).toBe('.h')
  expect(openWithType('Course/Exercise_1/Exercise_1.vcxproj.filters', false)).toBe('.filters')
  expect(openWithType('Course/Exercise_1/Makefile', false)).toBe('makefile')
  expect(openWithType('Course/v1.2/Makefile', false)).toBe('makefile')
})

it('names the types in the menu', () => {
  expect(typeLabel('folder')).toBe('folders')
  expect(typeLabel('.pdf')).toBe('.pdf files')
  expect(typeLabel('makefile')).toBe('files named makefile')
})

it('reads the stored apps, leaving out what is not one', () => {
  expect(readOpenWith({ '.h': { path: '/Applications/Xcode.app', name: 'Xcode' }, '.pdf': 'Preview', folder: null })).toEqual({
    '.h': { path: '/Applications/Xcode.app', name: 'Xcode' }
  })
  expect(readOpenWith(['x'])).toEqual({})
})
