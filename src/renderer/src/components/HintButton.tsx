import type { ComponentProps, ReactNode } from 'react'
import { Button } from './shadcn/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './shadcn/tooltip'

/** A button whose tooltip also shows on keyboard focus; `label` names it for screen readers too. */
export function HintButton({
  label,
  hint,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'aria-label' | 'title'> & { label: string; hint?: ReactNode }) {
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button aria-label={label} {...props}>
            {children}
          </Button>
        </TooltipTrigger>
        <TooltipContent sideOffset={6}>{hint ?? label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
