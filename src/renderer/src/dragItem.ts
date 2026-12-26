import type { DragEvent } from 'react'

export const CARRY_TYPE = 'application/x-brainspace-item'
export const FAVORITE_TYPE = 'application/x-brainspace-favorite'

export type CarriedItem =
  | { kind: 'deck'; id: number }
  | { kind: 'image'; id: string; image: string }
  | { kind: 'note' | 'file' | 'folder'; path: string }

let activeCarried: CarriedItem | null = null
let fromSidebar = false
let together: readonly CarriedItem[] = []

export const getActiveCarried = (): CarriedItem | null => activeCarried
/** The item being dragged, if it was picked up in the sidebar's tree: only that one opens in the split view. */
export const getSidebarCarried = (): CarriedItem | null => (fromSidebar ? activeCarried : null)
export const setActiveCarried = (item: CarriedItem | null): void => {
  activeCarried = item
  together = []
  fromSidebar = false
}
export const setCarriedTogether = (items: readonly CarriedItem[]): void => {
  together = items
}
export const carriedTogether = (item: CarriedItem): readonly CarriedItem[] => {
  const key = JSON.stringify(item)
  return together.length > 1 && together.some((one) => JSON.stringify(one) === key) ? together : [item]
}

const hasType = (dt: DataTransfer | null | undefined, type: string): boolean =>
  !!dt?.types && [...dt.types].includes(type)

export const hasCarried = (dt: DataTransfer | null | undefined): boolean => hasType(dt, CARRY_TYPE)

export const hasFavoriteDrag = (dt: DataTransfer | null | undefined): boolean => hasType(dt, FAVORITE_TYPE)

export const hasExternalFiles = (dt: DataTransfer | null | undefined): boolean =>
  !hasCarried(dt) && !hasFavoriteDrag(dt) && hasType(dt, 'Files')

export function readCarried(dt: DataTransfer | null | undefined): CarriedItem | null {
  if (!dt) return activeCarried
  const raw = dt.getData?.(CARRY_TYPE)
  if (!raw) return activeCarried
  try {
    return JSON.parse(raw) as CarriedItem
  } catch {
    return activeCarried
  }
}

export function writeCarried(dt: DataTransfer, item: CarriedItem, label?: string, origin: 'sidebar' | 'elsewhere' = 'elsewhere'): void {
  activeCarried = item
  together = []
  fromSidebar = origin === 'sidebar'
  dt.setData(CARRY_TYPE, JSON.stringify(item))
  if (label) dt.setData('text/plain', label)
}

/** WebKit often sets `relatedTarget` to null on `dragleave`; check pointer bounds to prevent flicker. */
export function isDragOutside(e: DragEvent<HTMLElement>): boolean {
  const related = e.relatedTarget as Node | null
  if (related && e.currentTarget.contains(related)) return false
  if (related) return true
  const rect = e.currentTarget.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return true
  return e.clientX <= rect.left || e.clientX >= rect.right || e.clientY <= rect.top || e.clientY >= rect.bottom
}

/** `webkitGetAsEntry` only works inside the synchronous drop handler. */
export function extractDroppedItems(dt: DataTransfer): { file: File | null; entry: FileSystemEntry | null }[] {
  const fromItems = dt.items
    ? [...dt.items]
        .filter((item) => item.kind === 'file')
        .map((item) => ({
          file: item.getAsFile(),
          entry: typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null
        }))
    : []
  if (fromItems.length > 0) return fromItems
  return dt.files ? [...dt.files].map((file) => ({ file, entry: null })) : []
}

export const isAttachmentPath = (path: string): boolean => /(^|\/)attachments\//.test(path)
