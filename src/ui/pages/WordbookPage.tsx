import { useMemo, useState } from 'preact/hooks'
import { exportEntriesToCsv } from '../../core/csv'
import {
  getEntryAudioUrl,
  getEntryLang,
  getWordbookLang,
  type Entry,
  type EntryStatus,
  type ReviewStage
} from '../../core/types'
import { formatDictItemPos } from '../../core/wordshkTags'
import { runPendingBackfill } from '../../dict/backfill'
import { useI18n } from '../../i18n'
import { deleteEntry } from '../../storage/repo'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { navigate } from '../router'
import {
  downloadTextFile,
  entriesSignal,
  playAudioUrl,
  refreshAppState,
  showToast,
  wordbooksSignal
} from '../state'

interface WordbookPageProps {
  wordbookId: string // 'all' or specific id
}

type SortField = 'createdAt' | 'due' | 'key'

function formatShortDate(ms: number): string {
  const d = new Date(ms)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function getEntryDefSummary(
  entry: Entry,
  pendingText: string,
  notfoundText: string
): string {
  const selectedTexts: string[] = []
  for (const occ of entry.occurrences) {
    if (occ.deleted || !occ.senses) continue
    for (const s of occ.senses) {
      if (!selectedTexts.includes(s.text)) selectedTexts.push(s.text)
    }
  }
  if (selectedTexts.length > 0) {
    return selectedTexts.join('；')
  }
  const firstDef = entry.dict?.items[0]?.defs[0]
  if (firstDef) return firstDef
  if (entry.status === 'pending') return pendingText
  if (entry.status === 'notfound') return notfoundText
  return ''
}

export function WordbookPage({ wordbookId }: WordbookPageProps) {
  const { lang: uiLang, m } = useI18n()
  const isAll = wordbookId === 'all'
  const wordbooks = wordbooksSignal.value
  const allEntries = entriesSignal.value
  const currentWb = isAll ? undefined : wordbooks.find((w) => w.id === wordbookId)

  const [search, setSearch] = useState('')
  const [stageFilter, setStageFilter] = useState<'all' | ReviewStage>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | EntryStatus>('all')
  const [sortField, setSortField] = useState<SortField>('createdAt')
  const [sortAsc, setSortAsc] = useState(false)
  const [backfilling, setBackfilling] = useState(false)
  const [deletingEntry, setDeletingEntry] = useState<Entry | null>(null)

  const wbNameMap = useMemo(
    () => new Map(wordbooks.map((w) => [w.id, w.name])),
    [wordbooks]
  )

  const scopedEntries = useMemo(() => {
    if (isAll) {
      return allEntries.filter((e) => wbNameMap.has(e.wordbookId))
    }
    return allEntries.filter((e) => e.wordbookId === wordbookId)
  }, [allEntries, isAll, wordbookId, wbNameMap])

  const pendingCount = useMemo(
    () =>
      scopedEntries.filter(
        (e) => e.status === 'pending' && getEntryLang(e) === 'en'
      ).length,
    [scopedEntries]
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = scopedEntries.filter((e) => {
      if (stageFilter !== 'all' && e.card.stage !== stageFilter) return false
      if (statusFilter !== 'all' && e.status !== statusFilter) return false
      if (q) {
        const keyMatch = e.key.toLowerCase().includes(q)
        const occMatch = e.occurrences.some(
          (o) =>
            !o.deleted &&
            (o.context.toLowerCase().includes(q) ||
              (o.source.label ?? '').toLowerCase().includes(q))
        )
        if (!keyMatch && !occMatch) return false
      }
      return true
    })

    return list.sort((a, b) => {
      let cmp = 0
      if (sortField === 'createdAt') {
        cmp = a.createdAt - b.createdAt
      } else if (sortField === 'due') {
        cmp = a.card.fsrs.due - b.card.fsrs.due
      } else {
        cmp = a.key.localeCompare(b.key)
      }
      return sortAsc ? cmp : -cmp
    })
  }, [scopedEntries, search, stageFilter, statusFilter, sortField, sortAsc])

  if (!isAll && !currentWb) {
    return (
      <div class="card stack-sm">
        <strong>{m.wordbookNotFound}</strong>
        <button type="button" class="btn" onClick={() => navigate('/wordbooks')}>
          {m.backToWordbooks}
        </button>
      </div>
    )
  }

  const currentWbLang = currentWb ? getWordbookLang(currentWb) : null

  const handleManualBackfill = async () => {
    setBackfilling(true)
    try {
      const res = await runPendingBackfill()
      await refreshAppState()
      if (res.stoppedReason === 'no_key') {
        showToast(m.backfillNoKey)
      } else if (res.stoppedReason === 'offline') {
        showToast(m.backfillOffline)
      } else if (res.stoppedReason === 'quota_exceeded') {
        showToast(m.backfillQuota)
      } else if (res.processed === 0) {
        showToast(m.backfillNone)
      } else {
        showToast(m.backfillDone(res.processed, res.found, res.notfound))
      }
    } finally {
      setBackfilling(false)
    }
  }

  const handleExportCsv = () => {
    const csv = exportEntriesToCsv(filtered, wbNameMap, uiLang)
    const filename = isAll
      ? m.exportAllCsvFile
      : `${currentWb?.name ?? 'wordbook'}.csv`
    downloadTextFile(filename, csv, 'text/csv;charset=utf-8')
    showToast(m.exportedCountCsvToast(filtered.length))
  }

  const handleDeleteEntry = async () => {
    if (!deletingEntry) return
    const key = deletingEntry.key
    await deleteEntry(deletingEntry.id)
    setDeletingEntry(null)
    await refreshAppState()
    showToast(m.deletedEntryToast(key))
  }

  return (
    <div class="stack">
      <div class="page-header">
        <div>
          <div class="row" style="gap: 8px">
            <h1 class="page-title">
              {isAll ? m.allWordbooksTitle : currentWb?.name}
            </h1>
            {currentWbLang && (
              <span class="badge">
                {currentWbLang === 'yue' ? m.langBadgeYue : m.langBadgeEn}
              </span>
            )}
          </div>
          {currentWb?.description && (
            <div class="small muted">{currentWb.description}</div>
          )}
        </div>
        <div class="row">
          <select
            class="select"
            style="width: auto"
            value={wordbookId}
            onChange={(e) => {
              const next = (e.target as HTMLSelectElement).value
              navigate(`/wordbooks/${encodeURIComponent(next)}`)
            }}
          >
            <option value="all">{m.allWordbooksOption}</option>
            {wordbooks.map((wb) => (
              <option key={wb.id} value={wb.id}>
                {wb.name}
              </option>
            ))}
          </select>
          {!isAll && (
            <button
              type="button"
              class="btn btn-primary"
              onClick={() =>
                navigate(`/review?wordbook=${encodeURIComponent(wordbookId)}`)
              }
            >
              {m.reviewOnlyThis}
            </button>
          )}
          <button type="button" class="btn" onClick={handleExportCsv}>
            {m.exportCsv}
          </button>
        </div>
      </div>

      {/* Filters & Sort */}
      <div class="card stack-sm">
        <input
          class="input"
          placeholder={m.searchEntriesPlaceholder}
          value={search}
          onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
        />
        <div class="row">
          <select
            class="select"
            style="width: auto"
            value={stageFilter}
            onChange={(e) =>
              setStageFilter((e.target as HTMLSelectElement).value as 'all' | ReviewStage)
            }
          >
            <option value="all">{m.filterAllStages}</option>
            <option value="recognition">
              {currentWbLang === 'yue'
                ? m.stageYue1
                : currentWbLang === 'en'
                  ? m.stageEn1
                  : `${m.stageEn1} / ${m.stageYue1}`}
            </option>
            <option value="spelling">
              {currentWbLang === 'yue'
                ? m.stageYue2
                : currentWbLang === 'en'
                  ? m.stageEn2
                  : `${m.stageEn2} / ${m.stageYue2}`}
            </option>
          </select>

          <select
            class="select"
            style="width: auto"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter((e.target as HTMLSelectElement).value as 'all' | EntryStatus)
            }
          >
            <option value="all">{m.filterAllStatus}</option>
            <option value="pending">{m.statusPending}</option>
            <option value="notfound">{m.statusNotfound}</option>
            <option value="ok">{m.statusOk}</option>
          </select>

          <select
            class="select"
            style="width: auto"
            value={sortField}
            onChange={(e) =>
              setSortField((e.target as HTMLSelectElement).value as SortField)
            }
          >
            <option value="createdAt">{m.sortCreatedAt}</option>
            <option value="due">{m.sortDue}</option>
            <option value="key">{m.sortKey}</option>
          </select>

          <button
            type="button"
            class="btn btn-sm"
            onClick={() => setSortAsc((v) => !v)}
          >
            {sortAsc ? m.sortAsc : m.sortDesc}
          </button>

          {pendingCount > 0 && (
            <button
              type="button"
              class="btn btn-sm btn-primary"
              disabled={backfilling}
              onClick={() => void handleManualBackfill()}
            >
              {backfilling ? m.backfilling : m.manualBackfill(pendingCount)}
            </button>
          )}
        </div>
      </div>

      {/* Entry list */}
      <div class="card" style="padding: 0; overflow: hidden">
        {filtered.length === 0 ? (
          <div style="padding: 24px; text-align: center" class="muted">
            {m.noEntriesMatch}
          </div>
        ) : (
          filtered.map((entry) => {
            const firstItem = entry.dict?.items[0]
            const fl = firstItem ? formatDictItemPos(firstItem, uiLang) : ''
            const summary = getEntryDefSummary(
              entry,
              m.statusPending,
              m.statusNotfound
            )
            const wbName = wbNameMap.get(entry.wordbookId) ?? ''
            const isYue = getEntryLang(entry) === 'yue'
            const audioUrl = getEntryAudioUrl(entry)
            const stageText = isYue
              ? entry.card.stage === 'spelling'
                ? m.stageYue2
                : m.stageYue1
              : entry.card.stage === 'spelling'
                ? m.stageEn2
                : m.stageEn1

            return (
              <div
                key={entry.id}
                class="entry-row"
                onClick={() => navigate(`/entries/${encodeURIComponent(entry.id)}`)}
              >
                <div style="flex: 1; min-width: 0">
                  <div class="row" style="gap: 6px; margin-bottom: 3px">
                    <strong>{entry.key}</strong>
                    {fl && <span class="badge">{fl}</span>}
                    {audioUrl && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        style="padding: 2px 8px; font-size: 0.78rem"
                        onClick={(e) => {
                          e.stopPropagation()
                          playAudioUrl(audioUrl)
                        }}
                      >
                        {m.pronounce}
                      </button>
                    )}
                    {entry.status === 'pending' && (
                      <span class="badge badge-warning">{m.statusPending}</span>
                    )}
                    {entry.status === 'notfound' && (
                      <span class="badge badge-danger">{m.statusNotfound}</span>
                    )}
                    {isAll && wbName && (
                      <span class="badge badge-primary">{wbName}</span>
                    )}
                  </div>
                  <div
                    class="small muted"
                    style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap"
                  >
                    {summary}
                  </div>
                </div>
                <div
                  class="row"
                  style="align-items: center; gap: 8px; flex-shrink: 0"
                >
                  <div
                    class="stack-sm"
                    style="align-items: flex-end; gap: 4px"
                  >
                    <span
                      class={`badge ${
                        entry.card.stage === 'spelling' ? 'badge-success' : ''
                      }`}
                    >
                      {stageText}
                    </span>
                    <span class="small muted">
                      {entry.card.fsrs.reps === 0
                        ? m.cardNew
                        : m.nextReviewDate(formatShortDate(entry.card.fsrs.due))}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="btn btn-sm btn-danger-outline"
                    onClick={(e) => {
                      e.stopPropagation()
                      setDeletingEntry(entry)
                    }}
                  >
                    {m.delete}
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingEntry)}
        title={m.deleteEntryTitle}
        message={deletingEntry ? m.deleteEntryConfirm(deletingEntry.key) : ''}
        confirmLabel={m.confirmDelete}
        danger
        onConfirm={() => void handleDeleteEntry()}
        onCancel={() => setDeletingEntry(null)}
      />
    </div>
  )
}
