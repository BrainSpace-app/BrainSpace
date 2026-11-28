/** The height of a row of a space's grid, in pixels; the same as `grid-auto-rows` of `.grid` in SpaceView.module.css. */
const ROW = 4

/**
 * A ref for a module of a space: its height in the grid's fine rows, kept up to date as it changes, so that the modules
 * after it find their place under it where it is shorter than its neighbors, as in a masonry layout.
 */
export function fitRows(el: HTMLElement | null): (() => void) | void {
  if (!el) return
  const fit = (): void => {
    el.style.gridRowEnd = `span ${Math.max(1, Math.ceil(el.offsetHeight / ROW))}`
  }
  fit()
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(fit)
  observer.observe(el)
  return () => observer.disconnect()
}
