import type { ComponentProps } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import styles from '../../css/dialog.module.css'

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger
const DialogClose = DialogPrimitive.Close
const DialogTitle = DialogPrimitive.Title
const DialogDescription = DialogPrimitive.Description

function DialogContent({
  className = '',
  overlayClassName = styles.overlay,
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { overlayClassName?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-slot="dialog-overlay" className={overlayClassName} />
      <DialogPrimitive.Content data-slot="dialog-content" className={`${styles.content} ${className}`} {...props}>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

function DialogHeader({ className = '', ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-header" className={`${styles.header} ${className}`} {...props} />
}

function DialogFooter({ className = '', ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-footer" className={`${styles.footer} ${className}`} {...props} />
}

export { Dialog, DialogTrigger, DialogClose, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription }
