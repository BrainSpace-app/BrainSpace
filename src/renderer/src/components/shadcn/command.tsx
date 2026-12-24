import type { ComponentProps, ReactNode } from 'react'
import { Command as CommandPrimitive } from 'cmdk'
import { SearchIcon } from 'lucide-react'
import styles from '../../css/command.module.css'

function Command({ className = '', ...props }: ComponentProps<typeof CommandPrimitive>) {
  return <CommandPrimitive data-slot="command" className={`${styles.command} ${className}`} {...props} />
}

function CommandInput({
  className = '',
  before,
  after,
  ...props
}: ComponentProps<typeof CommandPrimitive.Input> & { before?: ReactNode; after?: ReactNode }) {
  return (
    <div data-slot="command-input-wrapper" className={styles.inputWrapper}>
      <SearchIcon size={18} aria-hidden="true" />
      {before}
      <CommandPrimitive.Input data-slot="command-input" className={`${styles.input} ${className}`} {...props} />
      {after}
    </div>
  )
}

function CommandList({ className = '', ...props }: ComponentProps<typeof CommandPrimitive.List>) {
  return <CommandPrimitive.List data-slot="command-list" className={`${styles.list} ${className}`} {...props} />
}

function CommandEmpty({ className = '', ...props }: ComponentProps<typeof CommandPrimitive.Empty>) {
  return <CommandPrimitive.Empty data-slot="command-empty" className={`${styles.empty} ${className}`} {...props} />
}

function CommandGroup({ className = '', ...props }: ComponentProps<typeof CommandPrimitive.Group>) {
  return <CommandPrimitive.Group data-slot="command-group" className={`${styles.group} ${className}`} {...props} />
}

function CommandItem({ className = '', ...props }: ComponentProps<typeof CommandPrimitive.Item>) {
  return <CommandPrimitive.Item data-slot="command-item" className={`${styles.item} ${className}`} {...props} />
}

export { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem }
