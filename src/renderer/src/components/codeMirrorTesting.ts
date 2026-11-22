export function ignoreSelectionChange(): void {
  const dispatch = document.dispatchEvent.bind(document)
  document.dispatchEvent = (event: Event): boolean => event.type === 'selectionchange' || dispatch(event)
}
