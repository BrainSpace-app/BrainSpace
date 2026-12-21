import { cloneElement, type ComponentProps, type FocusEvent, type PointerEvent, type ReactElement, type ReactNode } from 'react'
import { useMountOnDemand } from '../hooks'
import { Button } from './shadcn/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './shadcn/tooltip'

type TriggerProps = {
  onPointerEnter?: (e: PointerEvent<HTMLElement>) => void
  onFocus?: (e: FocusEvent<HTMLElement>) => void
}

/** Shows `hint` in a tooltip while `children` (one element) is hovered or has keyboard focus. */
export function Hint({ hint, children }: { hint: ReactNode; children: ReactElement<TriggerProps> }) {
  const { mounted, mount, trigger } = useMountOnDemand<HTMLButtonElement>()
  if (!mounted) {
    const { onPointerEnter, onFocus } = children.props
    return cloneElement(children, {
      onPointerEnter: (e: PointerEvent<HTMLElement>) => {
        onPointerEnter?.(e)
        if (e.pointerType !== 'touch') mount(e)
      },
      onFocus: (e: FocusEvent<HTMLElement>) => {
        onFocus?.(e)
        mount(e)
      }
    })
  }
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild ref={trigger}>
          {children}
        </TooltipTrigger>
        <TooltipContent sideOffset={6}>{hint}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** A button whose tooltip also shows on keyboard focus; `label` names it for screen readers too. */
export function HintButton({
  label,
  hint,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'aria-label' | 'title'> & { label: string; hint?: ReactNode }) {
  return (
    <Hint hint={hint ?? label}>
      <Button aria-label={label} {...props}>
        {children}
      </Button>
    </Hint>
  )
}
