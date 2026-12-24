import { FileText, Layers } from 'lucide-react'
import type { ContentNode } from '../../../shared/folders'
import { noteName } from '../../../shared/notes'
import { pdfName } from '../../../shared/pdfs'
import { findPlace, readSpaceResume, SPACE_RESUME_SETTING } from '../../../shared/spaceResume'
import styles from '../css/SpaceContinue.module.css'
import { PDF_STUDY_PREFS, readStudyPrefs } from '../pdfStudyPrefs'
import { useSetting } from '../settings'
import { FileIcon } from './FileIcon'
import { Button } from './shadcn/button'

export function SpaceContinue({
  folder,
  nodes,
  onOpenDeck,
  onOpenNote,
  onOpenPdf
}: {
  folder: string
  nodes: readonly ContentNode[]
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  onOpenPdf?: (path: string) => void
}) {
  const [resume] = useSetting(SPACE_RESUME_SETTING, readSpaceResume)
  const [pdfPrefs] = useSetting(PDF_STUDY_PREFS, readStudyPrefs)
  const node = findPlace(nodes, resume[folder])
  if (!node || (node.kind === 'pdf' && !onOpenPdf)) return null

  const storedPage: unknown = node.kind === 'pdf' ? pdfPrefs[node.entry.path]?.page : undefined
  const page = typeof storedPage === 'number' && storedPage >= 1 ? Math.floor(storedPage) : null
  const name = node.kind === 'deck' ? node.deck.name : node.kind === 'pdf' ? pdfName(node.entry.name) : noteName(node.entry.name)
  const open = (): void => {
    if (node.kind === 'deck') onOpenDeck(node.deck.id)
    else if (node.kind === 'note') onOpenNote(node.entry.path)
    else onOpenPdf?.(node.entry.path)
  }

  return (
    <div className={styles.place}>
      <Button variant="outline" onClick={open} title={`Continue with “${name}”${page ? `, page ${page}` : ''}`}>
        {node.kind === 'pdf' ? <FileIcon path={node.entry.path} /> : node.kind === 'note' ? <FileText /> : node.deck.icon ? <span>{node.deck.icon}</span> : <Layers />}
        <span>Continue:</span>
        <span className={styles.name}>{name}</span>
        {page && <span className={styles.page}>p. {page}</span>}
      </Button>
    </div>
  )
}
