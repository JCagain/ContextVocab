import { useMemo, useState } from 'preact/hooks'
import { exportEntriesToCsv } from '../../core/csv'
import type { Entry, EntryStatus, ReviewStage } from '../../core/types'
import { runPendingBackfill } from '../../dict/backfill'
import { deleteEntry } from '../../storage/repo'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { navigate } from '../router'
import {
  downloadTextFile,
  entriesSignal,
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

function getEntryDefSummary(entry: Entry): string {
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
  if (entry.status === 'pending') return '待补查'
  if (entry.status === 'notfound') return '查无此词'
  return ''
}

export function WordbookPage({ wordbookId }: WordbookPageProps) {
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
    () => scopedEntries.filter((e) => e.status === 'pending').length,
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
        <strong>找不到该单词本</strong>
        <button type="button" class="btn" onClick={() => navigate('/wordbooks')}>
          返回单词本列表
        </button>
      </div>
    )
  }

  const handleManualBackfill = async () => {
    setBackfilling(true)
    try {
      const res = await runPendingBackfill()
      await refreshAppState()
      if (res.stoppedReason === 'no_key') {
        showToast('未配置韦氏密钥，请先在「设置」中填写。')
      } else if (res.stoppedReason === 'offline') {
        showToast('当前离线，无法补查。')
      } else if (res.stoppedReason === 'quota_exceeded') {
        showToast('今日韦氏 API 额度已达上限，已停止补查。')
      } else if (res.processed === 0) {
        showToast('没有需要补查的词条。')
      } else {
        showToast(`已补查 ${res.processed} 条（查得 ${res.found} 条，查无 ${res.notfound} 条）。`)
      }
    } finally {
      setBackfilling(false)
    }
  }

  const handleExportCsv = () => {
    const csv = exportEntriesToCsv(filtered, wbNameMap)
    const filename = isAll
      ? '全部生词.csv'
      : `${currentWb?.name ?? '单词本'}.csv`
    downloadTextFile(filename, csv, 'text/csv;charset=utf-8')
    showToast(`已导出 ${filtered.length} 条生词到 CSV。`)
  }

  const handleDeleteEntry = async () => {
    if (!deletingEntry) return
    const key = deletingEntry.key
    await deleteEntry(deletingEntry.id)
    setDeletingEntry(null)
    await refreshAppState()
    showToast(`已删除「${key}」。`)
  }

  return (
    <div class="stack">
      <div class="page-header">
        <div>
          <h1 class="page-title">{isAll ? '全部单词本生词' : currentWb?.name}</h1>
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
            <option value="all">全部单词本</option>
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
              只背这本
            </button>
          )}
          <button type="button" class="btn" onClick={handleExportCsv}>
            导出 CSV
          </button>
        </div>
      </div>

      {/* Filters & Sort */}
      <div class="card stack-sm">
        <input
          class="input"
          placeholder="搜索条目键、上下文原文或来源标签…"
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
            <option value="all">全部阶段</option>
            <option value="recognition">认读</option>
            <option value="spelling">拼写</option>
          </select>

          <select
            class="select"
            style="width: auto"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter((e.target as HTMLSelectElement).value as 'all' | EntryStatus)
            }
          >
            <option value="all">全部状态</option>
            <option value="pending">待补查</option>
            <option value="notfound">查无</option>
            <option value="ok">已查得</option>
          </select>

          <select
            class="select"
            style="width: auto"
            value={sortField}
            onChange={(e) =>
              setSortField((e.target as HTMLSelectElement).value as SortField)
            }
          >
            <option value="createdAt">按收录时间</option>
            <option value="due">按下次复习时间</option>
            <option value="key">按字母顺序</option>
          </select>

          <button
            type="button"
            class="btn btn-sm"
            onClick={() => setSortAsc((v) => !v)}
          >
            {sortAsc ? '正序 ↑' : '倒序 ↓'}
          </button>

          {pendingCount > 0 && (
            <button
              type="button"
              class="btn btn-sm btn-primary"
              disabled={backfilling}
              onClick={() => void handleManualBackfill()}
            >
              {backfilling ? '补查中…' : `手动补查（${pendingCount}）`}
            </button>
          )}
        </div>
      </div>

      {/* Entry list */}
      <div class="card" style="padding: 0; overflow: hidden">
        {filtered.length === 0 ? (
          <div style="padding: 24px; text-align: center" class="muted">
            当前筛选条件下暂无生词条目。
          </div>
        ) : (
          filtered.map((entry) => {
            const fl = entry.dict?.items[0]?.fl
            const summary = getEntryDefSummary(entry)
            const wbName = wbNameMap.get(entry.wordbookId) ?? ''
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
                    {entry.status === 'pending' && (
                      <span class="badge badge-warning">待补查</span>
                    )}
                    {entry.status === 'notfound' && (
                      <span class="badge badge-danger">查无</span>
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
                      {entry.card.stage === 'spelling' ? '拼写' : '认读'}
                    </span>
                    <span class="small muted">
                      {entry.card.fsrs.reps === 0
                        ? '新词'
                        : `下次 ${formatShortDate(entry.card.fsrs.due)}`}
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
                    删除
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingEntry)}
        title="删除生词条目"
        message={
          deletingEntry
            ? `确定要删除生词「${deletingEntry.key}」及其全部出处与复习记录吗？`
            : ''
        }
        confirmLabel="确认删除"
        danger
        onConfirm={() => void handleDeleteEntry()}
        onCancel={() => setDeletingEntry(null)}
      />
    </div>
  )
}
