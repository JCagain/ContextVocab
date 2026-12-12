import { useEffect, useState } from 'preact/hooks'
import { exportEntriesToCsv } from '../../core/csv'
import {
  getWordbookLang,
  type TargetLang,
  type WordbookMeta
} from '../../core/types'
import { useI18n } from '../../i18n'
import { createWordbook, deleteWordbook, saveSyncedSettings, updateWordbook } from '../../storage/repo'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { vocabUIConfigSignal } from '../config'
import { navigate } from '../router'
import {
  downloadTextFile,
  entriesSignal,
  refreshAppState,
  settingsSignal,
  showToast,
  syncStatusSignal,
  wordbooksSignal
} from '../state'

export function HomePage({ initialReviewWordbookId }: { initialReviewWordbookId?: string } = {}) {
  const { lang: uiLang, m } = useI18n()
  const uiConfig = vocabUIConfigSignal.value
  const supportedLangs: TargetLang[] =
    uiConfig.supportedTargetLangs && uiConfig.supportedTargetLangs.length > 0
      ? uiConfig.supportedTargetLangs
      : ['en', 'yue']
  const defaultLang = supportedLangs[0]
  const wordbooks = wordbooksSignal.value
  const entries = entriesSignal.value
  const sync = syncStatusSignal.value
  const waitingForFirstPull =
    sync.lastSyncAt === 0 && sync.kind !== 'unconfigured' && sync.kind !== 'synced'
  const [singleBook, setSingleBook] = useState(initialReviewWordbookId)
  const [savingScope, setSavingScope] = useState(false)
  const storedScope = settingsSignal.value.reviewScopeIds
  const scope = singleBook ? [singleBook] : storedScope
  const selectAll = scope === undefined || scope?.length === 0
  const selectedIds = new Set(selectAll ? wordbooks.map(wb => wb.id) : scope)

  // Refresh the counts when the next card becomes due, even if the page stays open.
  const [, setClock] = useState(0)
  const now = Date.now()
  let nextDue = Infinity
  const counts = new Map(wordbooks.map(wb => [wb.id, { total: 0, due: 0, fresh: 0 }]))
  let selectedDue = 0
  let selectedNew = 0
  for (const entry of entries) {
    const count = counts.get(entry.wordbookId)
    if (!count) continue
    count.total++
    if (entry.card.fsrs.reps === 0) {
      count.fresh++
      if (selectedIds.has(entry.wordbookId)) selectedNew++
    } else if (entry.card.fsrs.due <= now) {
      count.due++
      if (selectedIds.has(entry.wordbookId)) selectedDue++
    } else {
      nextDue = Math.min(nextDue, entry.card.fsrs.due)
    }
  }
  useEffect(() => {
    if (!Number.isFinite(nextDue)) return
    const timer = window.setTimeout(() => setClock(n => n + 1),
      Math.min(2147483647, Math.max(0, nextDue - Date.now())))
    return () => window.clearTimeout(timer)
  }, [nextDue, now])

  const setReviewScope = async (ids: string[] | null) => {
    const updated = { ...settingsSignal.value, reviewScopeIds: ids, prefsUpdatedAt: Date.now() }
    setSavingScope(true)
    try {
      await saveSyncedSettings(updated)
      settingsSignal.value = updated
      setSingleBook(undefined)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingScope(false)
    }
  }

  const toggleBook = (id: string) => {
    const ids = new Set(wordbooks.filter(wb => selectedIds.has(wb.id)).map(wb => wb.id))
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    if (ids.size === wordbooks.length) void setReviewScope([])
    else void setReviewScope(ids.size ? Array.from(ids) : null)
  }

  const startReview = (mode: 'due' | 'new') => {
    const params = new URLSearchParams({ mode })
    if (singleBook) params.set('wordbook', singleBook)
    navigate('/review?' + params.toString())
  }

  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newLang, setNewLang] = useState<TargetLang>(defaultLang)
  const [formError, setFormError] = useState('')

  const [editingWb, setEditingWb] = useState<WordbookMeta | null>(null)
  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editError, setEditError] = useState('')

  const [deletingWb, setDeletingWb] = useState<WordbookMeta | null>(null)

  const handleCreate = async () => {
    setFormError('')
    try {
      const targetLang = supportedLangs.includes(newLang) ? newLang : defaultLang
      await createWordbook(newName, newDesc, targetLang)
      await refreshAppState()
      setNewName('')
      setNewDesc('')
      setNewLang(defaultLang)
      setShowCreate(false)
      showToast(m.wbCreatedToast)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : m.wbCreateFail)
    }
  }

  const handleEditSave = async () => {
    if (!editingWb) return
    setEditError('')
    try {
      await updateWordbook(editingWb.id, editName, editDesc)
      await refreshAppState()
      setEditingWb(null)
      showToast(m.wbUpdatedToast)
    } catch (err) {
      setEditError(err instanceof Error ? err.message : m.wbUpdateFail)
    }
  }

  const handleDelete = async () => {
    if (!deletingWb) return
    const name = deletingWb.name
    await deleteWordbook(deletingWb.id)
    setDeletingWb(null)
    await refreshAppState(false)
    showToast(m.wbDeletedToast(name))
  }

  const handleExportCsv = (wb: WordbookMeta) => {
    const wbEntries = entries.filter((e) => e.wordbookId === wb.id)
    const csv = exportEntriesToCsv(wbEntries, new Map([[wb.id, wb.name]]), uiLang)
    downloadTextFile(`${wb.name}.csv`, csv, 'text/csv;charset=utf-8')
    showToast(m.exportedWbCsvToast(wb.name))
  }

  return (
    <div class="stack">
      <div class="page-header">
        <h1 class="page-title">{m.wordbooksTitle}</h1>
        <div class="row">
          <button
            type="button"
            class="btn"
            onClick={() => navigate('/wordbooks/all')}
          >
            {m.allEntriesBtn(entries.length)}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => {
              setFormError('')
              setNewLang(defaultLang)
              setShowCreate((v) => !v)
            }}
          >
            {m.newWordbookBtn}
          </button>
        </div>
      </div>

      <div class="row">
        <button type="button" class="btn btn-lg btn-primary" disabled={savingScope || !selectedDue}
          onClick={() => startReview('due')}>
          {m.dueReviewBtn(selectedDue)}
        </button>
        <button type="button" class="btn btn-lg" disabled={savingScope || !selectedNew}
          onClick={() => startReview('new')}>
          {m.learnNewBtn(selectedNew)}
        </button>
        <button type="button" class="btn btn-sm" onClick={() => void setReviewScope([])}
          disabled={savingScope || wordbooks.every(wb => selectedIds.has(wb.id))}>
          {m.selectAllWordbooks}
        </button>
      </div>

      {showCreate && (
        <div class="card stack-sm">
          <strong>{m.newWordbookTitle}</strong>
          {formError && <div class="alert alert-danger">{formError}</div>}
          <div class="field">
            <label class="field-label">{m.wbNameLabel}</label>
            <input
              class="input"
              placeholder={m.wbNamePlaceholder}
              value={newName}
              onInput={(e) => setNewName((e.target as HTMLInputElement).value)}
            />
          </div>
          {supportedLangs.length > 1 && (
            <div class="field">
              <label class="field-label">{m.wbLangLabel}</label>
              <select
                class="select"
                value={newLang}
                onChange={(e) =>
                  setNewLang((e.target as HTMLSelectElement).value as TargetLang)
                }
              >
                {supportedLangs.includes('en') && (
                  <option value="en">{m.wbLangOptEn}</option>
                )}
                {supportedLangs.includes('yue') && (
                  <option value="yue">{m.wbLangOptYue}</option>
                )}
              </select>
            </div>
          )}
          <div class="field">
            <label class="field-label">{m.wbDescLabel}</label>
            <input
              class="input"
              placeholder={m.wbDescPlaceholder}
              value={newDesc}
              onInput={(e) => setNewDesc((e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="row" style="justify-content: flex-end">
            <button
              type="button"
              class="btn"
              onClick={() => setShowCreate(false)}
            >
              {m.cancel}
            </button>
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => void handleCreate()}
            >
              {m.create}
            </button>
          </div>
        </div>
      )}

      {entries.length === 0 && waitingForFirstPull && (
        <div class="card" role="status">
          {sync.kind === 'error' ? sync.errorMessage || m.syncError
            : sync.kind === 'offline' ? m.syncOffline
            : sync.kind === 'syncing' ? m.syncSyncing : m.syncAwaitingFirst}
        </div>
      )}
      {entries.length === 0 && !waitingForFirstPull && (
        <div
          class="card stack-sm"
          style="background: var(--primary-soft); border-color: var(--primary-border)"
        >
          <strong>{uiConfig.emptyWelcomeAction?.title ?? m.welcomeTitle}</strong>
          <p class="small muted" style="margin: 0">
            {uiConfig.emptyWelcomeAction?.description ?? m.welcomeDesc}
          </p>
          <div>
            <button
              type="button"
              class="btn btn-primary"
              onClick={() =>
                uiConfig.emptyWelcomeAction
                  ? uiConfig.emptyWelcomeAction.onClick()
                  : navigate('/add')
              }
            >
              {uiConfig.emptyWelcomeAction?.buttonLabel ?? m.pasteFirstContext}
            </button>
          </div>
        </div>
      )}

      <div class="stack">
        {wordbooks.map((wb) => {
          const wbLang = getWordbookLang(wb)
          const { total, due: dueCount, fresh: newCount } = counts.get(wb.id)!

          return (
            <div
              key={wb.id}
              class="card card-clickable stack-sm"
              onClick={() => navigate(`/wordbooks/${encodeURIComponent(wb.id)}`)}
            >
              <div class="row-between">
                <div>
                  <div class="row" style="gap: 6px">
                    <label class="review-scope-check" onClick={e => e.stopPropagation()} title={m.includeInReview(wb.name)}>
                      <input type="checkbox" checked={selectedIds.has(wb.id)} disabled={savingScope}
                        aria-label={m.includeInReview(wb.name)} onChange={() => toggleBook(wb.id)} />
                    </label>
                    <strong style="font-size: 1.1rem">{wb.name}</strong>
                    <span class="badge">
                      {wbLang === 'yue' ? m.langBadgeYue : m.langBadgeEn}
                    </span>
                  </div>
                  {wb.description && (
                    <div class="small muted" style="margin-top: 2px">
                      {wb.description}
                    </div>
                  )}
                </div>
                <div class="row">
                  <span class="badge">{m.badgeTotal(total)}</span>
                  <span class={`badge ${dueCount > 0 ? 'badge-warning' : ''}`}>
                    {m.badgeDue(dueCount)}
                  </span>
                  <span class={`badge ${newCount > 0 ? 'badge-primary' : ''}`}>
                    {m.badgeNew(newCount)}
                  </span>
                </div>
              </div>

              <div
                class="row"
                style="justify-content: flex-end"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  onClick={() =>
                    navigate(`/review?wordbook=${encodeURIComponent(wb.id)}`)
                  }
                >
                  {m.reviewOnlyThis}
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => {
                    setEditingWb(wb)
                    setEditName(wb.name)
                    setEditDesc(wb.description ?? '')
                    setEditError('')
                  }}
                >
                  {m.editNameDesc}
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => handleExportCsv(wb)}
                >
                  {m.exportCsv}
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-danger-outline"
                  onClick={() => setDeletingWb(wb)}
                >
                  {m.delete}
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {editingWb && (
        <div class="modal-backdrop" onClick={() => setEditingWb(null)}>
          <div
            class="modal-panel"
            style="max-width: 440px"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="modal-header">
              <strong>{m.editWordbookTitle}</strong>
            </div>
            <div class="modal-body stack-sm">
              {editError && <div class="alert alert-danger">{editError}</div>}
              <div class="field">
                <label class="field-label">{m.wbNameLabel}</label>
                <input
                  class="input"
                  value={editName}
                  onInput={(e) => setEditName((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label class="field-label">{m.wbDescLabel}</label>
                <input
                  class="input"
                  value={editDesc}
                  onInput={(e) => setEditDesc((e.target as HTMLInputElement).value)}
                />
              </div>
            </div>
            <div class="modal-footer" style="justify-content: flex-end">
              <button
                type="button"
                class="btn"
                onClick={() => setEditingWb(null)}
              >
                {m.cancel}
              </button>
              <button
                type="button"
                class="btn btn-primary"
                onClick={() => void handleEditSave()}
              >
                {m.save}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingWb)}
        title={m.deleteWordbookTitle}
        message={deletingWb ? m.deleteWordbookConfirm(deletingWb.name) : ''}
        confirmLabel={m.confirmDelete}
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeletingWb(null)}
      />
    </div>
  )
}
