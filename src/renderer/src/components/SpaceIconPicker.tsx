import { RotateCcw, Search } from 'lucide-react'
import { useState } from 'react'
import { findIcons, spokenIcon, useSpaceIconSet } from '../spaceIcons'
import styles from '../css/SpaceIconPicker.module.css'
import { NamedIcon } from './SpaceIcon'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { Spinner } from './shadcn/spinner'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'

/** Picks a space's icon from Lucide's: suggestions for study subjects at first, and every icon by searching. */
export function SpaceIconPicker({ value, onChange }: { value: string | undefined; onChange: (icon: string | undefined) => void }) {
  const set = useSpaceIconSet()
  const [query, setQuery] = useState('')
  const names = set ? findIcons(Object.keys(set.icons), query) : []
  return (
    <div className={styles.picker}>
      <div className={styles.bar}>
        <span className={styles.preview} title={value ? spokenIcon(value) : 'The icon every space has'}>
          <NamedIcon name={value} aria-hidden="true" />
        </span>
        <div className={styles.search}>
          <Search aria-hidden="true" />
          <Input type="search" value={query} placeholder="Search 2,000 icons: flask, atom, globe…" aria-label="Search the icons" onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Button variant="outline" className={styles.reset} disabled={value === undefined} onClick={() => onChange(undefined)} title="Back to the icon every space has">
          <RotateCcw /> Default
        </Button>
      </div>
      {!set ? (
        <p className={styles.note}>
          <Spinner /> Loading the icons…
        </p>
      ) : names.length === 0 ? (
        <p className={styles.note}>No icon is called that. Try another word.</p>
      ) : (
        <ToggleGroup type="single" value={value ?? ''} onValueChange={(name) => name && onChange(name)} aria-label="Icon" className={styles.grid}>
          {names.map((name) => {
            const Icon = set.icons[name]
            return (
              <ToggleGroupItem key={name} value={name} aria-label={name} title={spokenIcon(name)} className={styles.item}>
                <Icon />
              </ToggleGroupItem>
            )
          })}
        </ToggleGroup>
      )}
      <p className={styles.credit}>
        Icons from Lucide, an open-source set (ISC license).
      </p>
    </div>
  )
}
