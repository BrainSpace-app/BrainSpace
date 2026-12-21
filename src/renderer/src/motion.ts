const REDUCE_QUERY = '(prefers-reduced-motion: reduce)'

/** Whether to leave out animations: the app's Animations setting is off, or the system asks for less motion. */
export function prefersReducedMotion(view: Window = window): boolean {
  if (view.document?.documentElement.dataset.motion === 'reduce') return true
  return view.matchMedia?.(REDUCE_QUERY).matches ?? false
}

export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth'
}

/** Calls `onChange` when either the app's setting or the system's changes; returns the function that stops watching. */
export function watchReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia?.(REDUCE_QUERY)
  query?.addEventListener('change', onChange)
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
  return () => {
    query?.removeEventListener('change', onChange)
    observer.disconnect()
  }
}
