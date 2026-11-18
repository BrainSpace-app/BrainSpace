import type { ReactNode } from 'react'

const Svg = ({ children }: { children: ReactNode }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
)

export const DecksIcon = () => (
  <Svg>
    <rect x="3" y="7" width="14" height="13" rx="2" />
    <path d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2" />
  </Svg>
)
export const StudyIcon = () => (
  <Svg>
    <path d="M12 3 2 8l10 5 10-5-10-5Z" />
    <path d="M6 10.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-5.5" />
  </Svg>
)
export const GearIcon = () => (
  <Svg>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
  </Svg>
)
export const SearchIcon = () => (
  <Svg>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4-4" />
  </Svg>
)
export const HomeIcon = () => (
  <Svg>
    <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1V10Z" />
  </Svg>
)
export const TrashIcon = () => (
  <Svg>
    <path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  </Svg>
)
export const PauseIcon = () => (
  <Svg>
    <path d="M9 5v14M15 5v14" />
  </Svg>
)
export const PlayIcon = () => (
  <Svg>
    <path d="m8 5 11 7-11 7V5Z" />
  </Svg>
)
export const SidebarIcon = () => (
  <Svg>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </Svg>
)
// the window buttons of the app's own title bar (Linux)
export const MinimizeIcon = () => (
  <Svg>
    <path d="M6 12h12" />
  </Svg>
)
export const MaximizeIcon = () => (
  <Svg>
    <rect x="6" y="6" width="12" height="12" rx="1.5" />
  </Svg>
)
export const RestoreIcon = () => (
  <Svg>
    <rect x="5" y="8" width="11" height="11" rx="1.5" />
    <path d="M8 5h9.5A1.5 1.5 0 0 1 19 6.5V16" />
  </Svg>
)
export const CloseIcon = () => (
  <Svg>
    <path d="m6 6 12 12M18 6 6 18" />
  </Svg>
)
export const MoveIcon = () => (
  <Svg>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    <path d="M10 13h6M13 10l3 3-3 3" />
  </Svg>
)
export const ResetIcon = () => (
  <Svg>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </Svg>
)
export const EditIcon = () => (
  <Svg>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" />
  </Svg>
)
/** Points right, or left with `left`. */
export const ChevronIcon = ({ left }: { left?: boolean }) => (
  <Svg>
    <path d={left ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} />
  </Svg>
)
export const PlusIcon = () => (
  <Svg>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)
export const MoreIcon = () => (
  <Svg>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </Svg>
)

// The app icon ("cards in orbit", resources/icon.svg) drawn small: the same shapes on the icon's 824px tile,
// without the stars and glows, and with a heavier ring, moon and text lines so they still read at 28px.
export const Logo = () => (
  <svg width="28" height="28" viewBox="100 100 824 824" aria-hidden="true">
    <defs>
      <radialGradient id="logo-tile" gradientUnits="userSpaceOnUse" cx="512" cy="380" r="700">
        <stop offset="0" stopColor="#24305a" />
        <stop offset="0.55" stopColor="#111729" />
        <stop offset="1" stopColor="#080a12" />
      </radialGradient>
      <linearGradient id="logo-ring" gradientUnits="userSpaceOnUse" x1="169" y1="710" x2="835" y2="494">
        <stop offset="0" stopColor="#dcd2c9" />
        <stop offset="0.4" stopColor="#f6eadc" />
        <stop offset="1" stopColor="#fff4e4" />
      </linearGradient>
    </defs>
    <rect x="100" y="100" width="824" height="824" rx="190" fill="url(#logo-tile)" />
    <path d="M169 710A350 108 -18 0 1 835 494" fill="none" stroke="#8e8985" strokeWidth="34" />
    <rect x="291" y="321" width="322" height="418" rx="40" fill="#e46c51" transform="rotate(-16 452 530)" />
    <rect x="411" y="321" width="322" height="418" rx="40" fill="#f29878" transform="rotate(14 572 530)" />
    <rect x="347" y="291" width="330" height="428" rx="44" fill="#fdf1e6" />
    <path
      d="M512 372C525 439 533 448 594 462C533 476 525 485 512 552C499 485 491 476 430 462C491 448 499 439 512 372Z"
      fill="#f08560"
    />
    <path d="M432 608H592" stroke="#4b5272" strokeWidth="30" strokeLinecap="round" />
    <path d="M169 710A350 108 -18 0 0 835 494" fill="none" stroke="url(#logo-ring)" strokeWidth="34" />
    <circle cx="835" cy="494" r="46" fill="#f9c74a" />
  </svg>
)
export const ShareIcon = () => (
  <Svg>
    <path d="M12 3v12M8 7l4-4 4 4" />
    <path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2" />
  </Svg>
)
export const ImportIcon = () => (
  <Svg>
    <path d="M12 3v12M8 11l4 4 4-4" />
    <path d="M8 9H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-2" />
  </Svg>
)
export const MicIcon = () => (
  <Svg>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Svg>
)
/** The study assistant: filled sparkles, drawn with a rounded outline for soft tips. */
export const AssistantIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 2.5Q12.1 8.4 17.5 10.5Q12.1 12.6 10 18.5Q7.9 12.6 2.5 10.5Q7.9 8.4 10 2.5Z" />
    <path d="M18.5 15.5Q19.3 17.7 21.5 18.5Q19.3 19.3 18.5 21.5Q17.7 19.3 15.5 18.5Q17.7 17.7 18.5 15.5Z" />
    <circle cx="19" cy="5" r="0.9" />
  </svg>
)
const FOLDER = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z'
export const FolderIcon = () => (
  <Svg>
    <path d={FOLDER} />
  </Svg>
)
export const FolderPlusIcon = () => (
  <Svg>
    <path d={FOLDER} />
    <path d="M12 10v6M9 13h6" />
  </Svg>
)
export const NoteIcon = () => (
  <Svg>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5M9 13h6M9 17h6" />
  </Svg>
)

export const ZoomInIcon = () => (
  <Svg>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5M8 11h6M11 8v6" />
  </Svg>
)
export const ZoomOutIcon = () => (
  <Svg>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5M8 11h6" />
  </Svg>
)
/** Show all of it: the corners of a frame. */
export const FitIcon = () => (
  <Svg>
    <path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" />
  </Svg>
)
/** The card graph: cards and the links between them. */
export const GraphIcon = () => (
  <Svg>
    <circle cx="6" cy="6.5" r="2.3" />
    <circle cx="18" cy="9" r="2.3" />
    <circle cx="10.5" cy="18" r="2.3" />
    <path d="M8.2 7l7.6 1.5M16.6 10.9l-4.7 5.4M7 8.6l2.7 7.3" />
  </Svg>
)
