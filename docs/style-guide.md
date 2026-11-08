# BrainSpace style guide

This guide covers the "cards in orbit" brand: the logo, the colour palette and the type. Use it for the app
icon, the website, release artwork and anything else that shows BrainSpace. It does not replace the app's own
UI theme (`src/renderer/src/styles.css`), which still uses the indigo accent.

The idea in one line: **flashcards in space**. A deep space-black ground, warm peach, coral and cream for the
cards, and amber only for the moon. No purple and no brain.

## Logo

The logo is a fan of three flashcards on a near-black tile. An orbit runs through the cards and an amber moon
sits at its end. The front card shows a four-point spark and two text lines.

| File | Use |
| --- | --- |
| `resources/icon.png` | App icon, 1024 px, with the 100 px transparent margin of the macOS icon grid |
| `resources/icon-256.png` | Windows app icon |
| `resources/icon.svg` | Vector master for print and the web |
| `resources/BrainSpace.icon` | macOS 26 icon (Icon Composer); the artwork as one layer on a navy fill |
| `Icons.tsx` › `Logo` | The app's sidebar logo, drawn small (28 px) |

**Construction** (on the 1024 px grid)

- Tile: 824 × 824 px with a 190 px corner radius and a 100 px margin.
- Front card: 330 × 428 px, radius 44 px, upright and centred. The two back cards are 322 × 418 px, turned −16°
  and +14°.
- Orbit: an ellipse, 700 × 216 px, tilted −18°, with a 16 px stroke. The top half runs behind the cards, the
  bottom half in front of them, and the two halves blend into each other at the left end.
- Moon: 54 px, at the right end of the orbit.

**Small sizes.** At 32 px and below, leave out the stars and the glows, and make the orbit, the moon and the text
line thicker so they still read (see `Logo` in `Icons.tsx`). Do not use the logo below 16 px.

**Clear space.** Keep at least the moon's diameter (about 6% of the tile) free around the tile.

**Don't**

- recolour the logo, or put the cards on a light tile
- add Liquid Glass or a bevel to the cards and the spark; they stay flat
- stretch, rotate or crop the tile
- add a brain, purple, or more planets

## Colour

The palette has three groups: the space it sits in, the warm cards, and one accent for highlights.

### Space

| Name | Hex | Use |
| --- | --- | --- |
| Void | `#080A12` | Darkest background, edges of the tile |
| Deep Space | `#111729` | Main dark background |
| Nebula | `#1F2A47` | Raised surfaces, the lighter centre of the tile |
| Halo | `#4A62A8` | Soft glows behind content only, never for text |
| Stardust | `#F4ECE2` | Stars, small dots |

### Cards

| Name | Hex | Use |
| --- | --- | --- |
| Cream | `#FFFBF6` | Card surfaces, text on dark backgrounds |
| Sand | `#F7DFCC` | Lower half of the card gradient, subtle fills |
| Peach | `#F8A98A` | Secondary card, light accents |
| Coral | `#EF7D5F` | **Primary brand colour**: the spark, buttons on dark backgrounds, links on dark backgrounds |
| Ember | `#D85A42` | Coral's darker end, pressed states |
| Rust | `#C2513A` | Coral on a light background, such as text or links on Cream |
| Ink | `#4B5272` | Text on Cream, the first text line on the card |
| Ash | `#B9B3B1` | Secondary text and lines on Cream |

### Accent

| Name | Hex | Use |
| --- | --- | --- |
| Moon | `#F9C74A` | The moon, focus rings, a single highlight per view |
| Moonlight | `#FFE9A6` | The moon's bright side |
| Amber | `#E9A623` | The moon's dark side |

Amber is the rarest colour. Use it for one thing at a time: the moon, a streak counter, a focus ring. If
everything is amber, nothing stands out.

### Gradients

| Name | Stops | Use |
| --- | --- | --- |
| Tile | radial, `#1F2A47` → `#111729` (55%) → `#080A12` | Dark backgrounds, the icon tile |
| Card | `#FFFBF6` → `#F7DFCC`, top to bottom | Card surfaces |
| Spark | `#F9A882` → `#EC6F50`, top to bottom | The spark, large coral shapes |
| Orbit | `#B3ACA5` → `#F6EADC` → `#FFF4E4` | The orbit, thin decorative lines |

### Contrast

Checked against WCAG 2.1 (4.5:1 for normal text, 3:1 for large text and UI parts):

| Foreground on background | Ratio | OK for |
| --- | --- | --- |
| Cream on Deep Space | 17.3:1 | All text |
| Moon on Deep Space | 11.3:1 | All text |
| Ash on Deep Space | 8.6:1 | All text |
| Coral on Deep Space | 6.6:1 | All text |
| Deep Space on Coral | 6.6:1 | Button labels |
| Ink on Cream | 7.4:1 | All text |
| Rust on Cream | 4.5:1 | All text |
| Ember on Cream | 3.7:1 | Large text and icons only |
| Halo on Deep Space | 3.1:1 | Decoration only |

## Type

| Role | Typeface | Weights |
| --- | --- | --- |
| Display: the wordmark, headlines, big numbers | **Space Grotesk** | 500, 700 |
| Text: UI, body copy | **Inter** (the app's font today) | 400, 500, 600 |
| Mono: code, card IDs, intervals | **Space Mono** | 400, 700 |

Space Grotesk fits the theme in name and in look: a geometric grotesque with quirky, slightly retro-futuristic
details that feels technical without being cold. It started as a sans version of Space Mono, so the two match. Inter
stays for running text, because it reads well at small UI sizes. All three are free under the SIL Open Font
License and are on Google Fonts.

```css
font-family: 'Space Grotesk', 'Inter', system-ui, sans-serif; /* display */
font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif; /* text */
font-family: 'Space Mono', ui-monospace, 'SF Mono', Menlo, monospace; /* mono */
```

**Wordmark.** "BrainSpace" in Space Grotesk Bold, one word with a capital B and S, letter-spacing −2%. On dark
backgrounds it is Cream, on light backgrounds Deep Space. It sits to the right of the logo, its cap height about
half the tile's height.

**Scale** (rem, 1 rem = 16 px)

| Style | Font | Size / line height | Letter-spacing |
| --- | --- | --- | --- |
| Display | Space Grotesk 700 | 3.5 / 1.05 | −2% |
| H1 | Space Grotesk 700 | 2.25 / 1.15 | −1.5% |
| H2 | Space Grotesk 500 | 1.5 / 1.25 | −1% |
| Eyebrow | Space Grotesk 500, uppercase | 0.8125 / 1.4 | +12%, in Coral |
| Body | Inter 400 | 1 / 1.6 | 0 |
| Small | Inter 400 | 0.875 / 1.5 | 0 |
| Mono | Space Mono 400 | 0.875 / 1.5 | 0 |

## Light and glow

- **Glow is light, not decoration.** It comes from the warm things (cards, moon, orbit) and lights up the space
  around them. Keep it soft and wide, with no hard edges.
- **Shadows are cool and dark** (`#05060C`, 35–50%), and fall straight down.
- **Stars are rare.** Use a handful of small, uneven dots, never a pattern.
- **Surfaces stay flat.** The tile may have a soft depth, but no glass or bevel on the cards.
