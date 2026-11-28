import { X } from 'lucide-react'
import styles from '../css/ImageViewer.module.css'
import { Button } from './shadcn/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from './shadcn/dialog'

/** A picture shown large over the app; Escape, the button or a click beside it closes it. */
export function ImageViewer({ src, title, onClose }: { src: string | null; title: string; onClose: () => void }) {
  return (
    <Dialog open={src !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={styles.viewer} aria-describedby={undefined}>
        <div className={styles.head}>
          <DialogTitle className={styles.title}>{title}</DialogTitle>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close">
              <X />
            </Button>
          </DialogClose>
        </div>
        {src && <img className={styles.image} src={src} alt={title} draggable={false} />}
      </DialogContent>
    </Dialog>
  )
}
