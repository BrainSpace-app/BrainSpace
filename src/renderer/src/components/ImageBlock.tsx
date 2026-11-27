import { useRef, useState } from 'react'
import { ImageViewer } from './ImageViewer'
import { mediaUrl } from '../../../shared/api'
import { readImage, shrinkImage } from '../images'
import { useRun } from '../hooks'
import type { Notify } from '../util'

export type ImageSize = 'small' | 'medium' | 'large'

const IMAGE_HEIGHTS: Record<ImageSize, string> = { small: '10rem', medium: '16rem', large: '26rem' }

/** A picture on a dashboard or in a space; in the edit mode, choose it and its height. */
export function ImageBlock({
  image,
  size,
  editing,
  notify,
  onChange
}: {
  image: string | null
  size: ImageSize
  editing: boolean
  notify: Notify
  onChange: (patch: { image?: string; size?: ImageSize }) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [large, setLarge] = useState(false)
  const run = useRun(notify)
  const choose = (file: File): Promise<void> =>
    run(async () => {
      const image = await shrinkImage(await readImage(file), 2400)
      onChange({ image: await window.api.saveImage(image.name, image.data) })
    })
  return (
    <div className="block-image">
      {image ? (
        <img
          src={mediaUrl(image)}
          alt=""
          style={{ height: IMAGE_HEIGHTS[size], cursor: editing ? undefined : 'zoom-in' }}
          draggable={false}
          onClick={() => !editing && setLarge(true)}
        />
      ) : (
        editing && (
          <button className="block-image-empty" onClick={() => input.current?.click()} style={{ height: IMAGE_HEIGHTS[size] }}>
            Choose an image…
          </button>
        )
      )}
      {editing && (
        <div className="row-actions">
          <button className="small-button" onClick={() => input.current?.click()}>
            {image ? 'Other image…' : 'Choose image…'}
          </button>
          <div className="segmented small" role="radiogroup" aria-label="Height">
            {(['small', 'medium', 'large'] as const).map((s) => (
              <button key={s} role="radio" aria-checked={size === s} className={size === s ? 'on' : ''} onClick={() => onChange({ size: s })}>
                {s[0].toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
          <input
            ref={input}
            type="file"
            accept="image/*,.heic,.heif"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void choose(file)
              e.target.value = ''
            }}
          />
        </div>
      )}
      <ImageViewer src={large && image ? mediaUrl(image) : null} title="Image" onClose={() => setLarge(false)} />
    </div>
  )
}
