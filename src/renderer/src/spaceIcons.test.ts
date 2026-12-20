import { icons } from 'lucide-react'
import { expect, it } from 'vitest'
import { findIcons, SUGGESTED_ICONS } from './spaceIcons'

const names = Object.keys(icons)

it('suggests only icons Lucide has, each once', () => {
  expect(SUGGESTED_ICONS.filter((name) => !names.includes(name))).toEqual([])
  expect(new Set(SUGGESTED_ICONS).size).toBe(SUGGESTED_ICONS.length)
})

it('finds icons by the words of their names, the suggested ones first', () => {
  expect(findIcons(names, '')).toEqual(SUGGESTED_ICONS)
  const flasks = findIcons(names, 'flask')
  expect(flasks[0]).toBe('FlaskConical')
  expect(flasks).toContain('FlaskRound')
  expect(findIcons(names, 'arrow down', 500).every((name) => /arrow/i.test(name) && /down/i.test(name))).toBe(true)
  expect(findIcons(names, 'zzzz')).toEqual([])
  expect(findIcons(names, 'a', 10)).toHaveLength(10)
})

it('keeps the icon of a space saved under a name Lucide has since renamed', async () => {
  const { icons: current, iconsByAnyName } = await import('./spaceIconSet')
  expect(iconsByAnyName.Bike).toBe(current.PersonCycling)
  expect(iconsByAnyName.FlaskConical).toBe(current.FlaskConical)
  const currentIcons = new Set(Object.values(current))
  expect(Object.values(iconsByAnyName).every((icon) => currentIcons.has(icon))).toBe(true)
})
