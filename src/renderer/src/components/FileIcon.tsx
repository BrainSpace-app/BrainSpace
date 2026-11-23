import { File, FileText, Image, Presentation, Sheet } from 'lucide-react'
import { useFileIcon } from '../fileIcons'
import styles from '../css/FileIcon.module.css'

/** The window's own icon for a file, by its extension: slides, documents, sheets, pictures. */
function DrawnIcon({ path }: { path: string }) {
  const ext = path.split('.').at(-1)?.toLowerCase() ?? ''
  if (['ppt', 'pptx', 'key', 'odp'].includes(ext)) return <Presentation />
  if (['xls', 'xlsx', 'csv', 'numbers', 'ods'].includes(ext)) return <Sheet />
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg'].includes(ext)) return <Image />
  if (['pdf', 'doc', 'docx', 'pages', 'odt', 'txt', 'rtf'].includes(ext)) return <FileText />
  return <File />
}

/** A file's icon as the system shows it (in Finder), else the window's own. */
export function FileIcon({ path, className = '' }: { path: string; className?: string }) {
  const icon = useFileIcon(path)
  return <span className={`${styles.icon} ${className}`}>{icon ? <img src={icon} alt="" draggable={false} /> : <DrawnIcon path={path} />}</span>
}
