import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Modal } from './Modal'

export interface PendingImage {
  id: number
  name: string
  data: Uint8Array
}

/** Crop area as fractions of the image: 0..1 */
interface Rect {
  x: number
  y: number
  w: number
  h: number
}

type Handle = 'nw' | 'ne' | 'sw' | 'se'
type Drag = { mode: 'move' | 'new' | Handle; x: number; y: number; rect: Rect }

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
const MIN = 0.02
const HANDLES: Handle[] = ['nw', 'ne', 'sw', 'se']

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', svg: 'image/svg+xml'
}
const extOf = (name: string): string => name.split('.').pop()?.toLowerCase() ?? ''

/** Vector images and (possibly animated) GIFs are inserted as they are. */
export const canCrop = (name: string): boolean => !['svg', 'gif'].includes(extOf(name))

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

/** The rectangle between two corners, inside the image. */
function between(x1: number, y1: number, x2: number, y2: number): Rect {
  const [left, right] = [clamp(Math.min(x1, x2), 0, 1), clamp(Math.max(x1, x2), 0, 1)]
  const [top, bottom] = [clamp(Math.min(y1, y2), 0, 1), clamp(Math.max(y1, y2), 0, 1)]
  return { x: left, y: top, w: right - left, h: bottom - top }
}

function dragged(drag: Drag, x: number, y: number): Rect {
  const r = drag.rect
  const dx = x - drag.x
  const dy = y - drag.y
  if (drag.mode === 'new') return between(drag.x, drag.y, x, y)
  if (drag.mode === 'move') return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) }
  // a corner moves, the opposite one stays
  const left = drag.mode.includes('w') ? r.x + dx : r.x
  const right = drag.mode.includes('e') ? r.x + r.w + dx : r.x + r.w
  const top = drag.mode.includes('n') ? r.y + dy : r.y
  const bottom = drag.mode.includes('s') ? r.y + r.h + dy : r.y + r.h
  return between(left, top, right, bottom)
}

async function cropImage(image: PendingImage, url: string, r: Rect): Promise<PendingImage> {
  const img = new Image()
  img.src = url
  await img.decode()
  const sx = Math.round(r.x * img.naturalWidth)
  const sy = Math.round(r.y * img.naturalHeight)
  const sw = Math.max(Math.round(r.w * img.naturalWidth), 1)
  const sh = Math.max(Math.round(r.h * img.naturalHeight), 1)
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  canvas.getContext('2d')!.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  const ext = extOf(image.name)
  const type = ['jpg', 'jpeg', 'webp'].includes(ext) ? MIME[ext] : 'image/png'
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92))
  if (!blob) throw new Error('Could not crop the image')
  const name = type === 'image/png' && ext !== 'png' ? image.name.replace(/\.[^.]*$/, '') + '.png' : image.name
  return { id: image.id, name, data: new Uint8Array(await blob.arrayBuffer()) }
}

/** Offers to crop an image before it goes onto the card. */
export function CropDialog({
  image,
  onDone,
  onCancel
}: {
  image: PendingImage
  onDone: (image: PendingImage) => void
  onCancel: () => void
}) {
  // created in the effect, so StrictMode's second run does not get a URL the first cleanup revoked
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const blob = new Blob([image.data as Uint8Array<ArrayBuffer>], { type: MIME[extOf(image.name)] })
    const created = URL.createObjectURL(blob)
    setUrl(created)
    return () => URL.revokeObjectURL(created)
  }, [image])
  const [rect, setRect] = useState<Rect>(FULL)
  const [busy, setBusy] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  const point = (e: PointerEvent): { x: number; y: number } => {
    const box = area.current!.getBoundingClientRect()
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height }
  }

  const onPointerDown = (e: PointerEvent): void => {
    e.preventDefault()
    const target = e.target as HTMLElement
    const mode = (target.dataset.handle as Handle | undefined) ?? (target.classList.contains('crop-rect') ? 'move' : 'new')
    drag.current = { mode, ...point(e), rect }
    area.current!.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent): void => {
    if (!drag.current) return
    const { x, y } = point(e)
    setRect(dragged(drag.current, x, y))
  }

  const onPointerUp = (): void => {
    drag.current = null
    // a click without dragging, or a tiny area, means no crop
    setRect((r) => (r.w < MIN || r.h < MIN ? FULL : r))
  }

  const cropped = rect.w < 0.999 || rect.h < 0.999
  const insert = async (): Promise<void> => {
    if (!cropped || !url) return onDone(image)
    setBusy(true)
    try {
      onDone(await cropImage(image, url, rect))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Crop image"
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <span className="spacer" />
          {cropped && (
            <button type="button" onClick={() => setRect(FULL)}>
              Reset
            </button>
          )}
          <button type="button" onClick={() => onDone(image)}>
            Insert uncropped
          </button>
          <button type="button" className="primary" disabled={busy} onClick={insert}>
            {cropped ? 'Crop and insert' : 'Insert'}
          </button>
        </>
      }
    >
      <p className="muted small crop-hint">Drag over the image to choose the part to keep.</p>
      <div className="crop-stage">
        <div
          ref={area}
          className="crop-area"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {url && <img src={url} alt="" draggable={false} />}
          <div
            className={`crop-rect ${cropped ? 'cropped' : ''}`}
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.w * 100}%`,
              height: `${rect.h * 100}%`
            }}
          >
            {HANDLES.map((h) => (
              <span key={h} className={`crop-handle ${h}`} data-handle={h} />
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
