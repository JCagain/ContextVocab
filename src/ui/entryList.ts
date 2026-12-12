import type { Entry, EntryStatus, ReviewStage } from '../core/types'

export interface EntryListView {
  wordbookId: string
  search: string
  stage: 'all' | ReviewStage
  status: 'all' | EntryStatus
  sort: 'createdAt' | 'due' | 'key'
  ascending: boolean
}

export function readEntryListView(params: URLSearchParams, wordbookId: string): EntryListView {
  const stage = params.get('stage')
  const status = params.get('status')
  const sort = params.get('sort')
  return {
    wordbookId,
    search: params.get('q') ?? '',
    stage: stage === 'recognition' || stage === 'spelling' ? stage : 'all',
    status: status === 'pending' || status === 'notfound' || status === 'ok' ? status : 'all',
    sort: sort === 'due' || sort === 'key' ? sort : 'createdAt',
    ascending: params.get('asc') === '1'
  }
}

export function entryListPath(view: EntryListView, entryId?: string): string {
  const params = new URLSearchParams()
  if (entryId) params.set('from', view.wordbookId)
  if (view.search) params.set('q', view.search)
  if (view.stage !== 'all') params.set('stage', view.stage)
  if (view.status !== 'all') params.set('status', view.status)
  if (view.sort !== 'createdAt') params.set('sort', view.sort)
  if (view.ascending) params.set('asc', '1')
  const path = entryId ? '/entries/' + encodeURIComponent(entryId) : '/wordbooks/' + encodeURIComponent(view.wordbookId)
  return params.size ? path + '?' + params.toString() : path
}

export function filterEntryList(entries: Entry[], view: EntryListView): Entry[] {
  const query = view.search.trim().toLowerCase()
  const list = entries.filter(entry => {
    if (view.wordbookId !== 'all' && entry.wordbookId !== view.wordbookId) return false
    if (view.stage !== 'all' && entry.card.stage !== view.stage) return false
    if (view.status !== 'all' && entry.status !== view.status) return false
    return !query || entry.key.toLowerCase().includes(query) || entry.occurrences.some(
      occ => !occ.deleted && (occ.context.toLowerCase().includes(query) ||
        (occ.source.label ?? '').toLowerCase().includes(query))
    )
  })
  return list.sort((a, b) => {
    let cmp: number
    if (view.sort === 'createdAt') cmp = a.createdAt - b.createdAt
    else if (view.sort === 'due') cmp = a.card.fsrs.due - b.card.fsrs.due
    else cmp = a.key.localeCompare(b.key)
    return view.ascending ? cmp : -cmp
  })
}
