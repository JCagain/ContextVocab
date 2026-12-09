import {
  getEntryLang,
  type Entry,
  type EntryStatus,
  type Occurrence,
  type TargetLang
} from './types'

export interface BookOccurrenceRecord {
  entryId: string
  wordbookId: string
  key: string
  lang: TargetLang
  status: EntryStatus
  entry: Entry
  occurrence: Occurrence
}

export interface QueryBookOccurrencesOptions {
  app?: string
  includeDeleted?: boolean
  activeWordbookIds?: ReadonlySet<string>
}

export type OccurrencePatch = Partial<
  Pick<
    Occurrence,
    | 'context'
    | 'ranges'
    | 'surface'
    | 'spellingParts'
    | 'translation'
    | 'source'
    | 'senses'
    | 'note'
    | 'deleted'
    | 'deletedAt'
  >
>

export interface BatchUpdateOccurrencesResult {
  updatedOccurrenceCount: number
  updatedEntryIds: string[]
}

export interface OccurrenceUpdateItem {
  occurrenceId: string
  entryId?: string
  patch: OccurrencePatch
}

/**
 * Select all external occurrences belonging to a given bookId from an in-memory entry list.
 * Filters out deleted entries, deleted occurrences, and deleted wordbooks (unless includeDeleted is true).
 */
export function selectOccurrencesByBook(
  entries: Entry[],
  bookId: string,
  options?: QueryBookOccurrencesOptions
): BookOccurrenceRecord[] {
  if (!bookId) return []
  const includeDeleted = options?.includeDeleted ?? false
  const appFilter = options?.app
  const activeWordbookIds = options?.activeWordbookIds
  const results: BookOccurrenceRecord[] = []

  for (const entry of entries) {
    if (!includeDeleted && entry.deleted) continue
    if (!includeDeleted && activeWordbookIds && !activeWordbookIds.has(entry.wordbookId)) {
      continue
    }
    const lang = getEntryLang(entry)
    for (const occ of entry.occurrences) {
      if (!includeDeleted && occ.deleted) continue
      if (occ.source.kind !== 'external') continue
      if (occ.source.refId !== bookId) continue
      if (appFilter !== undefined && occ.source.app !== appFilter) continue
      results.push({
        entryId: entry.id,
        wordbookId: entry.wordbookId,
        key: entry.key,
        lang,
        status: entry.status,
        entry,
        occurrence: occ
      })
    }
  }

  return results
}
