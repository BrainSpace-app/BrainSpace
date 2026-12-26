export function onPointerRelease(release: (e: MouseEvent) => void): void {
  const watch = new AbortController()
  const { signal } = watch
  window.addEventListener('pointercancel', () => watch.abort(), { signal })
  window.addEventListener('dragend', () => watch.abort(), { signal })
  window.addEventListener('pointerdown', () => watch.abort(), { signal, capture: true })
  window.addEventListener(
    'mouseup',
    (e) => {
      watch.abort()
      release(e)
    },
    { signal }
  )
}
