import { useEffect, useMemo, useState } from 'react'
import type { PdfAnnotation } from '../../shared/pdfs'
import { PdfAnnotationStore } from './pdfAnnotationStore'
import { onPdfsChanged } from './pdfSession'
import { errorMessage, type Notify } from './util'

export function usePdfAnnotations(path: string, openId: string | null, notify: Notify): { annotations: PdfAnnotation[]; isLoaded: boolean; store: PdfAnnotationStore } {
  const [loaded, setLoaded] = useState<PdfAnnotation[] | null>(null)
  const store = useMemo(() => new PdfAnnotationStore(path, setLoaded, (e) => notify(errorMessage(e), 'error')), [path, notify])

  useEffect(() => {
    store.start()
    const stop = onPdfsChanged((paths) => {
      if (!paths || paths.includes(path)) store.load()
    })
    return () => {
      stop()
      store.stop()
    }
  }, [store, path])

  useEffect(() => store.hold(openId), [store, openId])

  return { annotations: useMemo(() => loaded ?? [], [loaded]), isLoaded: loaded !== null, store }
}
