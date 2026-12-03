import { lazy, Suspense, type ComponentProps } from 'react'
import type { FieldInput as Editor } from './FieldInput'

const Loaded = lazy(() => import('./FieldInput').then((m) => ({ default: m.FieldInput })))

/** `FieldInput`, loaded when a field is first shown: Lexical is a large part of the window's script. */
export function FieldInput(props: ComponentProps<typeof Editor>) {
  return (
    <Suspense fallback={null}>
      <Loaded {...props} />
    </Suspense>
  )
}
