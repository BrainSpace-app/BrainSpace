import { createElement, type ComponentProps } from 'react'

/** Stand-ins for the shadcn components in tests: the Node test run cannot resolve their style imports. */
export const alert = {
  Alert: ({ variant: _variant, ...props }: ComponentProps<'div'> & { variant?: string }) => createElement('div', { role: 'alert', ...props }),
  AlertDescription: (props: ComponentProps<'div'>) => createElement('div', props)
}
export const button = {
  Button: ({ variant: _variant, size: _size, ...props }: ComponentProps<'button'> & { variant?: string; size?: string }) => createElement('button', props)
}
export const spinner = { Spinner: () => createElement('span', { role: 'status' }) }
