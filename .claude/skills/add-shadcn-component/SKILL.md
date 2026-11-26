---
name: add-shadcn-component
description: Port a shadcn/ui component into src/renderer/src/components/shadcn/ with its Tailwind classes moved into a CSS module that uses the app's color variables. Use when a UI change needs a control (tabs, slider, radio group, textarea, …) that the shadcn folder does not have yet.
argument-hint: "<component name>"
---

# Add a shadcn component

The app uses shadcn/ui components without Tailwind: each one keeps shadcn's structure and Radix primitive, and its
styles live in a CSS module.

## 1. Check it is missing

List `src/renderer/src/components/shadcn/`. If a component there already covers the need, use it and stop.

## 2. Get the source

Fetch the component's source from shadcn/ui (the "new-york" registry, `apps/v4/registry/new-york-v4/ui/<name>.tsx`
on GitHub, or the component page on ui.shadcn.com). Read one existing port with its CSS first to copy the style:
`components/shadcn/switch.tsx` with `css/switch.module.css`, and a larger one such as `select.tsx` with
`css/select.module.css`.

## 3. Port it

- File: `src/renderer/src/components/shadcn/<name>.tsx`. Styles: `src/renderer/src/css/<name>.module.css`, imported as
  `import styles from '../../css/<name>.module.css'`.
- Import the primitive from `radix-ui` (`import { Tabs as TabsPrimitive } from 'radix-ui'`), never `@radix-ui/react-*`.
  If it needs a package other than `radix-ui` and `lucide-react`, ask the user before adding it.
- Keep shadcn's exported names, `data-slot` attributes and props. Take `className = ''` and append it:
  `` className={`${styles.root} ${className}`} ``. No `cn(...)`, no `cva`, no Tailwind strings.
- Variants and sizes become `data-*` attributes or plain class lookups (`styles[variant]`), as `button.tsx` does.
- Translate each Tailwind class into CSS by hand. Colors come only from the variables in `src/renderer/src/styles.css`
  (`var(--accent)`, `var(--border)`, `var(--muted)`, …); look up which exist, never write hex, `rgb()` or named
  colors. Radix state selectors become attribute selectors: `.root[data-state='checked']`, `[data-disabled]`.
- Keep focus-visible outlines and disabled styles; keep icons from `lucide-react`.
- No comments unless something is non-obvious.

## 4. Verify

- `pnpm typecheck`, `pnpm lint`, `pnpm test`.
- Use it where it was needed, then check it in both the light and the dark theme (the `run` skill can launch the app
  and take screenshots).
- Commit on its own: `feat(ui): add the shadcn <name> component`.
