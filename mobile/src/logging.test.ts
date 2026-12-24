import { expect, it } from 'vitest'
import config from '../../capacitor.config'

it('keeps plug-in calls, which carry passwords and keys, out of the device log', () => {
  expect(config.loggingBehavior).toBe('none')
  expect(config.android?.loggingBehavior).toBeUndefined()
  expect(config.ios?.loggingBehavior).toBeUndefined()
})
