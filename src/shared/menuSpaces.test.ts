import { expect, it } from 'vitest'
import { spaceMenu } from './menuSpaces'

const space = (path: string, favorite = false) => ({ path, name: path.split('/').at(-1)!, favorite })

it('lists the favorites first, then the spaces at the top, then one submenu for each folder above spaces', () => {
  const { favorites, others } = spaceMenu([
    space('Uni/Semester 10/Math'),
    space('Master', true),
    space('Uni/Semester 2/Italian', true),
    space('Uni/Semester 2/Biology'),
    space('Archive'),
    space('Uni/Semester 10/Algebra')
  ])
  expect(favorites).toEqual([
    { label: 'Master', path: 'Master' },
    { label: 'Italian', path: 'Uni/Semester 2/Italian' }
  ])
  expect(others).toEqual([
    { label: 'Archive', path: 'Archive' },
    { label: 'Master', path: 'Master' },
    { label: 'Uni/Semester 2', submenu: [{ label: 'Biology', path: 'Uni/Semester 2/Biology' }, { label: 'Italian', path: 'Uni/Semester 2/Italian' }] },
    { label: 'Uni/Semester 10', submenu: [{ label: 'Algebra', path: 'Uni/Semester 10/Algebra' }, { label: 'Math', path: 'Uni/Semester 10/Math' }] }
  ])
})

it('has nothing to list without spaces', () => {
  expect(spaceMenu([])).toEqual({ favorites: [], others: [] })
})
