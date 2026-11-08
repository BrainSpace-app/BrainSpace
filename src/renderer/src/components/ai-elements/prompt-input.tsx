import styles from '@/css/prompt-input.module.css'
import { Button } from '@/components/shadcn/button'
import { SelectTrigger } from '@/components/shadcn/select'
import { Spinner } from '@/components/shadcn/spinner'
import { SquareIcon } from 'lucide-react'
import type { ComponentProps, FormEvent, HTMLAttributes, KeyboardEvent, MouseEvent } from 'react'

export function PromptInput({ className, onSubmit, children, ...props }: Omit<HTMLAttributes<HTMLFormElement>, 'onSubmit'> & {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <form className={`${styles.promptInput} ${className ?? ''}`} onSubmit={(event) => { event.preventDefault(); onSubmit(event) }} {...props}>
      <div data-slot="input-group" className={styles.inputGroup} role="group">{children}</div>
    </form>
  )
}

export function PromptInputTextarea({ onKeyDown, className, ...props }: ComponentProps<'textarea'>) {
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    onKeyDown?.(e)
    if (e.defaultPrevented || e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    const { form } = e.currentTarget
    const submitButton = form?.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (!submitButton?.disabled) form?.requestSubmit()
  }

  return <textarea data-slot="input-group-control" name="message" className={`${styles.promptInputTextarea} ${className ?? ''}`} onKeyDown={handleKeyDown} {...props} />
}

export function PromptInputFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div role="group" className={`${styles.promptInputFooter} ${className ?? ''}`} {...props} />
}

export function PromptInputTools({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`${styles.promptInputTools} ${className ?? ''}`} {...props} />
}

export function PromptInputButton({ variant = 'ghost', size = 'icon-sm', type = 'button', className, ...props }: ComponentProps<typeof Button>) {
  return <Button size={size} type={type} variant={variant} className={`${styles.promptInputButton} ${className ?? ''}`} {...props} />
}

export function PromptInputSubmit({ className, variant = 'default', size = 'icon-sm', status, onStop, onClick, children, ...props }: ComponentProps<typeof Button> & {
  status?: 'submitted' | 'streaming' | 'ready'
  onStop?: () => void
}) {
  const isGenerating = status === 'submitted' || status === 'streaming'
  const icon = status === 'submitted' ? <Spinner /> : status === 'streaming' ? <SquareIcon className={styles.iconSquareIcon} /> : null
  const handleClick = (e: MouseEvent<HTMLButtonElement>): void => {
    if (isGenerating && onStop) {
      e.preventDefault()
      onStop()
    } else onClick?.(e)
  }

  return (
    <Button aria-label={isGenerating ? 'Stop' : 'Submit'} className={`${styles.promptInputButton} ${className ?? ''}`} onClick={handleClick}
      size={size} type={isGenerating && onStop ? 'button' : 'submit'} variant={variant} {...props}>
      {children ?? icon}
    </Button>
  )
}

export function PromptInputSelectTrigger({ className, ...props }: ComponentProps<typeof SelectTrigger>) {
  return <SelectTrigger className={`${styles.promptInputSelectTrigger} ${className ?? ''}`} {...props} />
}
