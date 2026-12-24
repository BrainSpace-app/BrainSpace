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
