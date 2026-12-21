/** A step of the tour: the element marked `data-tour={target}`, and what to say about it. */
export interface TourStep {
  target: string
  title: string
  text: string
}

export const TOUR_STEPS: readonly TourStep[] = [
  { target: 'search', title: 'Search everything', text: 'Find decks, spaces, folders, cards and notes from here.' },
  { target: 'home', title: 'Home', text: 'What is due today, what you studied lately, and the blocks you add yourself.' },
  { target: 'spaces', title: 'Spaces', text: 'A board for each subject, with its decks, notes, PDFs and widgets.' },
  { target: 'contents', title: 'Your contents', text: 'Decks, notes, PDFs and folders. Drag them to put them in order.' },
  { target: 'create', title: 'Make something new', text: 'Start a deck, a note, a folder or a space.' },
  { target: 'add-cards', title: 'Add cards', text: 'Write a front and a back. BrainSpace schedules when each card comes back.' },
  { target: 'settings', title: 'Settings', text: 'Themes, study options, sync and AI live here.' },
  { target: 'help', title: 'Help', text: 'Every part of BrainSpace explained. The introduction and this tour are in the Welcome panel on Home.' }
]

const isDisplayed = (element: Element): boolean => element.getClientRects().length > 0

export const tourTarget = (target: string): HTMLElement | null => {
  const element = document.querySelector<HTMLElement>(`[data-tour="${target}"]`)
  return element && isDisplayed(element) ? element : null
}

/** The steps whose element is on the page now: a hidden sidebar or a page without the button leaves its steps out. */
export const shownSteps = (steps: readonly TourStep[], find: (target: string) => Element | null = tourTarget): TourStep[] =>
  steps.filter((step) => find(step.target) !== null)
