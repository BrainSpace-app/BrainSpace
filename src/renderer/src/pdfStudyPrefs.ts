import { isWithin, movedPath } from '../../shared/notes'
import type { PdfLayout, PdfZoom } from './pdfDocumentViewer'
import { updateSetting } from './settings'

/** Where the user left off in each PDF, by its path. */
export const PDF_STUDY_PREFS = 'pdfStudyPrefs'

export interface PdfStudyPref {
  page?: number
  notePath?: string | null
  deckId?: number | null
  tags?: string
  zoom?: PdfZoom
  layout?: PdfLayout
}

export const readStudyPrefs = (stored: unknown): Record<string, PdfStudyPref> =>
  stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, PdfStudyPref>) : {}

export function patchStudyPref(
  prefs: Record<string, PdfStudyPref>,
  path: string,
  patch: Partial<PdfStudyPref>
): Record<string, PdfStudyPref> {
  const pref = prefs[path] ?? {}
  const changes = (Object.keys(patch) as (keyof PdfStudyPref)[]).some((field) => pref[field] !== patch[field])
  return changes ? { ...prefs, [path]: { ...pref, ...patch } } : prefs
}

/** Keeps each PDF's place when it or its folder is moved or renamed (`to`), and forgets it when trashed (`to` null). */
export function movePdfStudyPrefs(from: string, to: string | null): void {
  updateSetting(PDF_STUDY_PREFS, readStudyPrefs, (prefs) =>
    !Object.keys(prefs).some((path) => isWithin(path, from))
      ? prefs
      : Object.fromEntries(
          Object.entries(prefs).flatMap(([path, pref]) => (!isWithin(path, from) ? [[path, pref]] : to === null ? [] : [[movedPath(path, from, to), pref]]))
        )
  )
}
