import { coreAccelerators } from './shortcuts'

// The shortcuts of plug-ins' menu items: what an accelerator may look like and which of them a plug-in gets. The core's
// shortcuts always win, and between plug-ins the first one wins (live plug-ins before the others, then by id).

type Modifier = 'CommandOrControl' | 'Shift'

const MODIFIERS: Record<string, Modifier> = {
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  command: 'CommandOrControl',
  cmd: 'CommandOrControl',
  control: 'CommandOrControl',
  ctrl: 'CommandOrControl',
  shift: 'Shift'
}

const ORDER: Modifier[] = ['CommandOrControl', 'Shift']
const KEY = /^(?:[a-z0-9]|F(?:[1-9]|1[0-2])|[,./;[\]\\=-])$/i

/**
 * The accelerator in the form the app uses (`CommandOrControl+Shift+T`), or null when it is not one a plug-in may take:
 * one key after the modifiers, each modifier once, and CommandOrControl among them. Alt and Option are not offered: on
 * Windows and Linux AltGr sends Ctrl+Alt (AltGr+Q types @ on a German keyboard), and on the Mac Option+letter types a
 * character, so such a shortcut would swallow typing.
 */
export function normalizeAccelerator(text: string): string | null {
  const parts = text.split('+')
  const key = parts.pop() ?? ''
  if (!KEY.test(key)) return null
  const modifiers = new Set<Modifier>()
  for (const part of parts) {
    const modifier = MODIFIERS[part.toLowerCase()]
    if (!modifier || modifiers.has(modifier)) return null
    modifiers.add(modifier)
  }
  if (!modifiers.has('CommandOrControl')) return null
  return [...ORDER.filter((m) => modifiers.has(m)), key.toUpperCase()].join('+')
}

export const menuItemKey = (pluginId: string, itemId: string): string => `${pluginId}/${itemId}`

export interface ShortcutRequest {
  id: string
  /** Live plug-ins are served before the others. */
  live: boolean
  items: { id: string; shortcut?: string | null }[]
}

/** The shortcut each menu item ends up with, by `menuItemKey`; items whose shortcut was refused or not given are left out. */
export function acceptedShortcuts(plugins: readonly ShortcutRequest[]): Map<string, string> {
  const taken = new Set(coreAccelerators().flatMap((accelerator) => normalizeAccelerator(accelerator) ?? []))
  const accepted = new Map<string, string>()
  const served = [...plugins].sort((a, b) => Number(b.live) - Number(a.live) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  for (const plugin of served) {
    for (const item of plugin.items) {
      const shortcut = item.shortcut ? normalizeAccelerator(item.shortcut) : null
      if (!shortcut || taken.has(shortcut)) continue
      taken.add(shortcut)
      accepted.set(menuItemKey(plugin.id, item.id), shortcut)
    }
  }
  return accepted
}
