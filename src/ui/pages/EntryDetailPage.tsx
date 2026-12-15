import type { ComponentChildren } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { createInitialCardState } from '../../core/review'
import {
  getEntryAudioUrl,
  getEntryLang,
  getWordbookLang,
  type DictData,
  type DictItem,
  type Entry,
  type MwDictSource,
  type Occurrence,
  type OccurrenceSense
} from '../../core/types'
import { formatDictItemPos } from '../../core/wordshkTags'
import { lookupMerriamWebster, MW_SOURCE_LABELS } from '../../dict/mw'
import { lookupWordshk } from '../../dict/wordshk'
import { useI18n } from '../../i18n'
import {
  deleteEntry,
  getEntriesByWordbookAndKey,
  getEntry,
  mergeEntriesInSameWordbook,
  moveEntryToWordbook,
  saveEntry
} from '../../storage/repo'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ExtraRefsHost } from '../components/ExtraRefsHost'
import { HighlightedContext } from '../components/HighlightedContext'
import { ManualDictEditor } from '../components/ManualDictEditor'
import { vocabUIConfigSignal, type JumpToSourceState } from '../config'
import { entryListPath, filterEntryList, readEntryListView } from '../entryList'
import { currentRoute, navigate } from '../router'
import {
  entriesSignal,
  playAudioUrl,
  refreshAppState,
  settingsSignal,
  showToast,
  wordbooksSignal
} from '../state'

export interface EntryDetailPageProps {
  entryId: string
  renderExtraRefs?: (occurrence: Occurrence) => ComponentChildren
  onJumpToSource?: (occurrence: Occurrence) => void
  getJumpToSourceState?: (occurrence: Occurrence) => JumpToSourceState | null
}

function formatDateTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`
}

export function EntryDetailPage(props: EntryDetailPageProps) {
  return <EntryDetail key={props.entryId} {...props} />
}

function EntryDetail({
  entryId,
  renderExtraRefs,
  onJumpToSource,
  getJumpToSourceState
}: EntryDetailPageProps) {
  const { lang: uiLang, m } = useI18n()
  const uiConfig = vocabUIConfigSignal.value
  const effectiveRenderExtraRefs = renderExtraRefs ?? uiConfig.renderExtraRefs
  const effectiveOnJumpToSource = onJumpToSource ?? uiConfig.onJumpToSource
  const effectiveGetJumpToSourceState =
    getJumpToSourceState ?? uiConfig.getJumpToSourceState
  const [entry, setEntry] = useState<Entry | null>(null)
  const [loading, setLoading] = useState(true)

  const [editingKey, setEditingKey] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [keyConflictTargets, setKeyConflictTargets] = useState<Entry[]>([])

  const [moveTargetWbId, setMoveTargetWbId] = useState('')
  const [moveConflictTargets, setMoveConflictTargets] = useState<Entry[]>([])

  const [queryInput, setQueryInput] = useState('')
  const [requerying, setRequerying] = useState(false)
  const [expandAllDefs, setExpandAllDefs] = useState(false)
  const [showManualDict, setShowManualDict] = useState(false)

  const [editingOccId, setEditingOccId] = useState<string | null>(null)
  const [occLabel, setOccLabel] = useState('')
  const [occTranslation, setOccTranslation] = useState('')
  const [occNote, setOccNote] = useState('')
  const [occParts, setOccParts] = useState<string[]>([])
  const [occSenses, setOccSenses] = useState<OccurrenceSense[]>([])

  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState(false)
  const [deletingLastOccId, setDeletingLastOccId] = useState<string | null>(null)

  const loadEntry = async () => {
    setLoading(true)
    const found = await getEntry(entryId)
    if (found && !found.deleted) {
      setEntry(found)
      setKeyInput(found.key)
      setQueryInput(found.query || found.key)
      setMoveTargetWbId(found.wordbookId)
    } else {
      setEntry(null)
    }
    setLoading(false)
  }

  useEffect(() => {
    void loadEntry()
  }, [entryId])

  const route = currentRoute.value
  const sourceView = route.page === 'entry' && route.entryId === entryId ? route.list : undefined
  const view = useMemo(() => sourceView ?? readEntryListView(new URLSearchParams(), entry?.wordbookId ?? 'all'),
    [sourceView, entry?.wordbookId])
  const wordbooks = wordbooksSignal.value
  const entries = entriesSignal.value
  const list = useMemo(() => {
    const activeBooks = new Set(wordbooks.map(wb => wb.id))
    return filterEntryList(entries.filter(e => activeBooks.has(e.wordbookId)), view)
  }, [wordbooks, entries, view])

  if (loading) {
    return <div class="card muted">{m.loading}</div>
  }

  if (!entry) {
    return (
      <div class="card stack-sm">
        <strong>{m.entryNotFound}</strong>
        <button type="button" class="btn" onClick={() => navigate('/wordbooks')}>
          {m.backToWordbooks}
        </button>
      </div>
    )
  }

  const entryLang = getEntryLang(entry)
  const index = list.findIndex(e => e.id === entry.id)
  const previous = list[index - 1]
  const next = index >= 0 ? list[index + 1] : undefined
  const isYue = entryLang === 'yue'
  const sameLangWordbooks = wordbooksSignal.value.filter(
    (wb) => getWordbookLang(wb) === entryLang
  )
  const activeOccurrences = entry.occurrences.filter((o) => !o.deleted)

  const selectedSensesAll: OccurrenceSense[] = []
  for (const occ of activeOccurrences) {
    if (!occ.senses) continue
    for (const s of occ.senses) {
      if (
        !selectedSensesAll.some(
          (x) => x.entryId === s.entryId && x.defIndex === s.defIndex
        )
      ) {
        selectedSensesAll.push(s)
      }
    }
  }

  const normalizeKey = (raw: string) =>
    isYue ? raw.trim() : raw.trim().toLowerCase()

  // --- Key edit with duplicate check ---
  const handleSaveKeyClick = async () => {
    const clean = normalizeKey(keyInput)
    if (!clean) {
      showToast(m.entryKeyEmpty)
      return
    }
    const matches = (await getEntriesByWordbookAndKey(entry.wordbookId, clean)).filter(
      (item) => item.id !== entry.id
    )
    if (matches.length > 0) {
      setKeyConflictTargets(matches)
      return
    }
    setKeyConflictTargets([])
    if (clean === entry.key) {
      setEditingKey(false)
      return
    }
    const updated: Entry = {
      ...entry,
      key: clean,
      metaUpdatedAt: Date.now()
    }
    await saveEntry(updated, true)
    await refreshAppState()
    setEntry(updated)
    setEditingKey(false)
    showToast(m.updatedKeyToast)
  }

  const handleKeepIndependentKey = async () => {
    const clean = normalizeKey(keyInput)
    if (clean === entry.key) {
      setKeyConflictTargets([])
      setEditingKey(false)
      return
    }
    const updated: Entry = {
      ...entry,
      key: clean,
      metaUpdatedAt: Date.now()
    }
    await saveEntry(updated, true)
    await refreshAppState()
    setEntry(updated)
    setKeyConflictTargets([])
    setEditingKey(false)
    showToast(m.updatedKeyKeepToast)
  }

  const handleMergeIntoTarget = async (targetId: string) => {
    const merged = await mergeEntriesInSameWordbook(entry.id, targetId)
    await refreshAppState()
    setKeyConflictTargets([])
    showToast(m.mergedToTargetToast)
    navigate(`/entries/${encodeURIComponent(merged.id)}`)
  }

  // --- Move wordbook ---
  const handleMoveWordbook = async () => {
    if (!moveTargetWbId || moveTargetWbId === entry.wordbookId) return
    const matches = await getEntriesByWordbookAndKey(moveTargetWbId, entry.key)
    if (matches.length > 0) {
      setMoveConflictTargets(matches)
      return
    }
    const moved = await moveEntryToWordbook(entry.id, moveTargetWbId)
    await refreshAppState()
    showToast(m.movedToast)
    navigate(`/entries/${encodeURIComponent(moved.id)}`)
  }

  const handleConfirmMove = async (mergeTargetId?: string) => {
    const moved = await moveEntryToWordbook(entry.id, moveTargetWbId, mergeTargetId)
    await refreshAppState()
    setMoveConflictTargets([])
    showToast(mergeTargetId ? m.movedMergedToast : m.movedIndependentToast)
    navigate(`/entries/${encodeURIComponent(moved.id)}`)
  }

  // --- Re-query / Manual dict ---
  const handleRequery = async (forcedSource?: MwDictSource) => {
    const q = isYue ? queryInput.trim() : queryInput.trim().toLowerCase()
    if (!q) return
    setRequerying(true)
    try {
      if (isYue) {
        const res = await lookupWordshk(q)
        if (res.kind === 'error') {
          showToast(res.message)
          return
        }
        const now = Date.now()
        if (res.kind === 'ok') {
          const updated: Entry = {
            ...entry,
            query: q,
            status: 'ok',
            dict: res.dict,
            metaUpdatedAt: now
          }
          await saveEntry(updated, true)
          await refreshAppState()
          setEntry(updated)
          showToast(m.dictUpdatedToast(m.sourceWordshk))
        } else {
          const updated: Entry = {
            ...entry,
            query: q,
            status: 'notfound',
            metaUpdatedAt: now
          }
          await saveEntry(updated, true)
          await refreshAppState()
          setEntry(updated)
          showToast(
            res.kind === 'suggestions'
              ? m.dictSuggestionsToast(res.suggestions.slice(0, 5).join(', '))
              : m.dictNotFoundToast
          )
        }
        return
      }

      const res = await lookupMerriamWebster(
        q,
        {
          learnersKey: settingsSignal.value.mwKey,
          collegiateKey: settingsSignal.value.mwCollegiateKey
        },
        forcedSource ? { source: forcedSource } : undefined
      )
      if (res.kind === 'error') {
        showToast(res.message)
        return
      }
      const now = Date.now()
      if (res.kind === 'ok') {
        const updated: Entry = {
          ...entry,
          query: q,
          status: 'ok',
          dict: res.dict,
          metaUpdatedAt: now
        }
        await saveEntry(updated, true)
        await refreshAppState()
        setEntry(updated)
        const srcLabel =
          res.dict.source === 'manual'
            ? m.sourceManual
            : res.dict.source === 'wordshk'
              ? m.sourceWordshk
              : MW_SOURCE_LABELS[res.dict.source]
        showToast(m.dictUpdatedToast(srcLabel))
      } else {
        const updated: Entry = {
          ...entry,
          query: q,
          status: 'notfound',
          metaUpdatedAt: now
        }
        await saveEntry(updated, true)
        await refreshAppState()
        setEntry(updated)
        showToast(
          res.kind === 'suggestions'
            ? m.dictSuggestionsToast(res.suggestions.slice(0, 5).join(', '))
            : m.dictNotFoundToast
        )
      }
    } finally {
      setRequerying(false)
    }
  }

  const handleSaveManualDict = async (dict: DictData) => {
    const updated: Entry = {
      ...entry,
      status: 'ok',
      dict,
      metaUpdatedAt: Date.now()
    }
    await saveEntry(updated, true)
    await refreshAppState()
    setEntry(updated)
    setShowManualDict(false)
    showToast(m.savedManualDictToast)
  }

  // --- Reset review state ---
  const handleResetToNew = async () => {
    const updated: Entry = {
      ...entry,
      card: createInitialCardState(Date.now())
    }
    await saveEntry(updated, true)
    await refreshAppState()
    setEntry(updated)
    setConfirmReset(false)
    showToast(m.resetDoneToast)
  }

  // --- Delete entry ---
  const handleDeleteEntry = async () => {
    await deleteEntry(entry.id)
    await refreshAppState()
    setConfirmDeleteEntry(false)
    showToast(m.deletedEntryDetailToast)
    navigate(entryListPath(view))
  }

  // --- Edit / Delete occurrence ---
  const startEditOcc = (occ: Occurrence) => {
    setEditingOccId(occ.id)
    setOccLabel(occ.source.label ?? '')
    setOccTranslation(occ.translation ?? '')
    setOccNote(occ.note)
    setOccParts([...occ.spellingParts])
    setOccSenses(occ.senses ? [...occ.senses] : [])
  }

  const saveEditOcc = async () => {
    if (!editingOccId) return
    const cleanParts = isYue
      ? [entry.key]
      : occParts.map((p) => p.trim()).filter(Boolean)
    if (cleanParts.length === 0) {
      showToast(m.spellingPartsRequired)
      return
    }
    const now = Date.now()
    const nextOccurrences = entry.occurrences.map((o) => {
      if (o.id !== editingOccId) return o
      const nextSource =
        o.source.kind === 'manual'
          ? { kind: 'manual' as const, label: occLabel.trim() || undefined }
          : { ...o.source, label: occLabel.trim() || o.source.label }
      return {
        ...o,
        source: nextSource,
        translation: occTranslation.trim() || undefined,
        note: occNote.trim(),
        spellingParts: isYue ? o.spellingParts : cleanParts,
        senses: occSenses.length > 0 ? occSenses : undefined,
        updatedAt: now
      }
    })
    const updated: Entry = { ...entry, occurrences: nextOccurrences }
    await saveEntry(updated, true)
    await refreshAppState()
    setEntry(updated)
    setEditingOccId(null)
    showToast(m.updatedOccToast)
  }

  const handleRequestDeleteOcc = async (occId: string) => {
    if (activeOccurrences.length <= 1) {
      setDeletingLastOccId(occId)
      return
    }
    await performDeleteOcc(occId)
  }

  const performDeleteOcc = async (occId: string) => {
    const now = Date.now()
    const nextOccurrences = entry.occurrences.map((o) =>
      o.id === occId
        ? { ...o, deleted: true, deletedAt: Math.max(now, o.updatedAt + 1) }
        : o
    )
    const updated: Entry = { ...entry, occurrences: nextOccurrences }
    await saveEntry(updated, true)
    await refreshAppState()
    setEntry(updated)
    setDeletingLastOccId(null)
    showToast(m.deletedOccToast)
  }

  const primaryAudio = getEntryAudioUrl(entry)
  const renderDictItemHeader = (item: DictItem) => {
    const posLabel = formatDictItemPos(item, uiLang)
    return (
      <div class="row-between">
        <div class="row">
          <strong>{item.hw}</strong>
          {posLabel && <span class="badge">{posLabel}</span>}
          {item.unreviewed && (
            <span class="badge badge-warning">{m.badgeUnreviewed}</span>
          )}
          {item.ipa && (
            <span class="small muted">
              {isYue ? item.ipa : `/${item.ipa}/`}
            </span>
          )}
        </div>
        {!isYue && item.audioUrl && (
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => playAudioUrl(item.audioUrl)}
          >
            {m.pronounce}
          </button>
        )}
      </div>
    )
  }
  const hasLearnersKey = Boolean(settingsSignal.value.mwKey.trim())
  const hasCollegiateKey = Boolean((settingsSignal.value.mwCollegiateKey ?? '').trim())
  const hasBothKeys = !isYue && hasLearnersKey && hasCollegiateKey

  const dictSourceLabel = (() => {
    if (!entry.dict) return ''
    if (entry.dict.source === 'manual') return m.sourceManual
    if (entry.dict.source === 'wordshk') return m.sourceWordshk
    return MW_SOURCE_LABELS[entry.dict.source]
  })()

  const stageLabel = isYue
    ? entry.card.stage === 'spelling'
      ? m.stageYue2Card
      : m.stageYue1Card
    : entry.card.stage === 'spelling'
      ? m.stageEn2Card
      : m.stageEn1Card

  return (
    <div class="stack">
      <div class="row-between">
        <div class="row">
          <button type="button" class="btn btn-sm" onClick={() => navigate(entryListPath(view))}>
            {m.backToWordbook}
          </button>
          <button type="button" class="btn btn-sm" disabled={!previous}
            onClick={() => previous && navigate(entryListPath(view, previous.id))}>
            {m.previousEntry}
          </button>
          <button type="button" class="btn btn-sm" disabled={!next}
            onClick={() => next && navigate(entryListPath(view, next.id))}>
            {m.nextEntry}
          </button>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-danger-outline"
          onClick={() => setConfirmDeleteEntry(true)}
        >
          {m.deleteEntryBtn}
        </button>
      </div>

      {/* Header: Entry key + wordbook move */}
      <div class="card stack-sm">
        <div class="row-between">
          {!editingKey ? (
            <div class="row">
              <h1 class="page-title">{entry.key}</h1>
              <span class="badge">
                {isYue ? m.langBadgeYue : m.langBadgeEn}
              </span>
              {primaryAudio && (
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => playAudioUrl(primaryAudio)}
                >
                  {m.pronounce}
                </button>
              )}
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setEditingKey(true)}
              >
                {m.editEntryKey}
              </button>
            </div>
          ) : (
            <div class="row" style="flex: 1">
              <input
                class="input"
                style="max-width: 280px"
                value={keyInput}
                onInput={(e) => setKeyInput((e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                class="btn btn-sm btn-primary"
                onClick={() => void handleSaveKeyClick()}
              >
                {m.save}
              </button>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => {
                  setKeyInput(entry.key)
                  setEditingKey(false)
                  setKeyConflictTargets([])
                }}
              >
                {m.cancel}
              </button>
            </div>
          )}

          <div class="row">
            {editingKey && primaryAudio && (
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => playAudioUrl(primaryAudio)}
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
          </div>
        </div>

        {keyConflictTargets.length > 0 && (
          <div class="alert alert-warning stack-sm">
            <div>{m.keyConflictPrompt(normalizeKey(keyInput))}</div>
            <div class="row">
              {keyConflictTargets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  class="btn btn-sm btn-primary"
                  onClick={() => void handleMergeIntoTarget(t.id)}
                >
                  {m.mergeIntoExisting(
                    t.occurrences.filter((o) => !o.deleted).length
                  )}
                </button>
              ))}
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => void handleKeepIndependentKey()}
              >
                {m.keepIndependent}
              </button>
            </div>
          </div>
        )}

        <div class="row">
          <span class="small muted">{m.belongingWordbook}</span>
          <select
            class="select control-sm"
            style="width: auto"
            value={moveTargetWbId}
            onChange={(e) =>
              setMoveTargetWbId((e.target as HTMLSelectElement).value)
            }
          >
            {sameLangWordbooks.map((wb) => (
              <option key={wb.id} value={wb.id}>
                {wb.name}
              </option>
            ))}
          </select>
          {moveTargetWbId !== entry.wordbookId && (
            <button
              type="button"
              class="btn btn-sm btn-primary"
              onClick={() => void handleMoveWordbook()}
            >
              {m.moveToThisWordbook}
            </button>
          )}
        </div>

        {moveConflictTargets.length > 0 && (
          <div class="alert alert-warning stack-sm">
            <div>{m.moveConflictPrompt(entry.key)}</div>
            <div class="row">
              {moveConflictTargets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  class="btn btn-sm btn-primary"
                  onClick={() => void handleConfirmMove(t.id)}
                >
                  {m.mergeIntoTargetEntry(
                    t.occurrences.filter((o) => !o.deleted).length
                  )}
                </button>
              ))}
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => void handleConfirmMove()}
              >
                {m.moveKeepIndependent}
              </button>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setMoveConflictTargets([])}
              >
                {m.cancel}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Dictionary Info */}
      <div class="card stack-sm">
        <div class="row-between">
          <div class="row">
            <h2 class="section-title" style="margin: 0">
              {m.dictInfoTitle}
            </h2>
            {entry.dict && (
              <span class="badge badge-primary">{dictSourceLabel}</span>
            )}
          </div>
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => setShowManualDict((v) => !v)}
          >
            {m.manualEditDict}
          </button>
        </div>

        <div class="row">
          <input
            class="input control-sm"
            style="flex: 1"
            value={queryInput}
            placeholder={m.queryPlaceholder}
            onInput={(e) => setQueryInput((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            class="btn btn-sm"
            disabled={requerying}
            onClick={() => void handleRequery()}
          >
            {requerying ? m.searching : m.requeryFull}
          </button>
          {hasBothKeys && (
            <button
              type="button"
              class="btn btn-sm"
              disabled={requerying}
              onClick={() =>
                void handleRequery(
                  entry.dict?.source === 'mw-collegiate'
                    ? 'mw-learners'
                    : 'mw-collegiate'
                )
              }
            >
              {entry.dict?.source === 'mw-collegiate'
                ? m.switchToLearners
                : m.switchToCollegiate}
            </button>
          )}
        </div>

        {showManualDict && (
          <ManualDictEditor
            initialHeadword={entry.key}
            initialDict={entry.dict}
            lang={entryLang}
            onSave={(d) => void handleSaveManualDict(d)}
            onCancel={() => setShowManualDict(false)}
          />
        )}

        {!entry.dict ? (
          <div class="small muted">
            {entry.status === 'pending' ? m.pendingStatusDesc : m.notfoundStatusDesc}
          </div>
        ) : (
          <div class="stack-sm">
            {selectedSensesAll.length > 0 && !expandAllDefs ? (
              <>
                <div class="small muted">{m.selectedSensesTitle}</div>
                {entry.dict.items
                  .filter((item) =>
                    selectedSensesAll.some((s) => s.entryId === item.entryId)
                  )
                  .map((item) => {
                    const itemSenses = selectedSensesAll.filter(
                      (s) => s.entryId === item.entryId
                    )
                    return (
                      <div
                        key={item.entryId}
                        style="padding: 8px 0; border-bottom: 1px solid var(--border)"
                      >
                        {renderDictItemHeader(item)}
                        <ul style="margin: 6px 0 0; padding-left: 20px">
                          {itemSenses.map((s, idx) => {
                            const eg = item.examples?.[s.defIndex]
                            return (
                              <li key={idx} class="small">
                                <div>{s.text}</div>
                                {eg && (
                                  <div
                                    class="muted"
                                    style="margin-top: 2px; padding-left: 8px; border-left: 2px solid var(--border)"
                                  >
                                    <div>{eg.yue}</div>
                                    <div>{eg.eng}</div>
                                  </div>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )
                  })}
                {(() => {
                  const orphanSenses = selectedSensesAll.filter(
                    (s) => !entry.dict!.items.some((it) => it.entryId === s.entryId)
                  )
                  if (orphanSenses.length === 0) return null
                  return (
                    <ul style="margin: 0; padding-left: 20px">
                      {orphanSenses.map((s, idx) => (
                        <li key={idx}>{s.text}</li>
                      ))}
                    </ul>
                  )
                })()}
                <div>
                  <button
                    type="button"
                    class="btn btn-sm"
                    onClick={() => setExpandAllDefs(true)}
                  >
                    {m.expandAllDefs}
                  </button>
                </div>
              </>
            ) : (
              <>
                {entry.dict.items.map((item) => (
                  <div
                    key={item.entryId}
                    style="padding: 8px 0; border-bottom: 1px solid var(--border)"
                  >
                    {renderDictItemHeader(item)}
                    <ol style="margin: 6px 0 0; padding-left: 20px">
                      {item.defs.map((d, i) => {
                        const eg = item.examples?.[i]
                        return (
                          <li key={i} class="small">
                            <div>{d}</div>
                            {eg && (
                              <div
                                class="muted"
                                style="margin-top: 2px; padding-left: 8px; border-left: 2px solid var(--border)"
                              >
                                <div>{eg.yue}</div>
                                <div>{eg.eng}</div>
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ol>
                  </div>
                ))}
                {selectedSensesAll.length > 0 && (
                  <div>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => setExpandAllDefs(false)}
                    >
                      {m.onlySelectedDefs}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Review Info */}
      <div class="card row-between">
        <div class="stack-sm" style="gap: 4px">
          <h2 class="section-title" style="margin: 0">
            {m.reviewStateTitle}
          </h2>
          <div class="row small">
            <span class="badge badge-primary">
              {m.stagePrefix(stageLabel)}
            </span>
            <span class="badge">{m.streakCount(entry.card.streak)}</span>
            <span class="muted">
              {entry.card.fsrs.reps === 0
                ? m.notStudiedYet
                : m.nextReviewTime(formatDateTime(entry.card.fsrs.due))}
            </span>
          </div>
        </div>
        <button
          type="button"
          class="btn btn-sm"
          onClick={() => setConfirmReset(true)}
        >
          {m.resetToNewBtn}
        </button>
      </div>

      {/* Occurrences */}
      <div class="stack-sm">
        <h2 class="section-title">
          {m.occurrencesTitle(activeOccurrences.length)}
        </h2>
        {activeOccurrences.length === 0 ? (
          <div class="card small muted">
            {isYue ? m.noOccurrencesDescYue : m.noOccurrencesDesc}
          </div>
        ) : (
          activeOccurrences.map((occ) => {
            const isEditing = editingOccId === occ.id
            const jumpState =
              occ.source.kind === 'external' && effectiveOnJumpToSource
                ? effectiveGetJumpToSourceState
                  ? effectiveGetJumpToSourceState(occ)
                  : {}
                : null
            return (
              <div key={occ.id} class="card stack-sm">
                <div class="row-between">
                  <div class="row">
                    {occ.source.label && (
                      <span class="badge badge-primary">{occ.source.label}</span>
                    )}
                    {occ.source.kind === 'external' && (
                      <span class="badge">
                        {m.externalSourcePrefix(occ.source.app)}
                      </span>
                    )}
                    <span class="small muted">{formatDateTime(occ.createdAt)}</span>
                  </div>
                  <div class="row">
                    {occ.source.kind === 'external' &&
                      effectiveOnJumpToSource &&
                      jumpState !== null && (
                        <>
                          <button
                            type="button"
                            class="btn btn-sm"
                            disabled={Boolean(jumpState.disabled)}
                            title={jumpState.reason}
                            onClick={() => effectiveOnJumpToSource(occ)}
                          >
                            {m.jumpToSourceBtn}
                          </button>
                          {jumpState.disabled && jumpState.reason && (
                            <span class="small muted">{jumpState.reason}</span>
                          )}
                        </>
                      )}
                    {!isEditing && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        onClick={() => startEditOcc(occ)}
                      >
                        {m.edit}
                      </button>
                    )}
                    <button
                      type="button"
                      class="btn btn-sm btn-danger-outline"
                      onClick={() => void handleRequestDeleteOcc(occ.id)}
                    >
                      {m.deleteOccBtn}
                    </button>
                  </div>
                </div>

                <div style="line-height: 1.7">
                  <HighlightedContext context={occ.context} ranges={occ.ranges} />
                </div>

                {!isEditing ? (
                  <>
                    {occ.translation && (
                      <div class="small muted">
                        {m.translationPrefix}
                        {occ.translation}
                      </div>
                    )}
                    {occ.source.kind === 'external' && effectiveRenderExtraRefs && (
                      <ExtraRefsHost
                        key={occ.id}
                        occurrence={occ}
                        renderExtraRefs={effectiveRenderExtraRefs}
                      />
                    )}
                    {!isYue && (
                      <div class="small">
                        <span class="muted">{m.spellingAnswerPrefix}</span>
                        <code>{occ.spellingParts.join(' | ')}</code>
                      </div>
                    )}
                    {occ.senses && occ.senses.length > 0 && (
                      <div class="small">
                        <span class="muted">{m.selectedSensesInline}</span>
                        {occ.senses.map((s) => s.text).join('；')}
                      </div>
                    )}
                    {occ.note && (
                      <div class="small">
                        {m.notePrefix}
                        {occ.note}
                      </div>
                    )}
                  </>
                ) : (
                  <div
                    class="stack-sm"
                    style="padding-top: 8px; border-top: 1px solid var(--border)"
                  >
                    <div class="field">
                      <label class="field-label">{m.editSourceLabel}</label>
                      <input
                        class="input"
                        value={occLabel}
                        onInput={(e) =>
                          setOccLabel((e.target as HTMLInputElement).value)
                        }
                      />
                    </div>
                    <div class="field">
                      <label class="field-label">{m.editTranslation}</label>
                      <textarea
                        class="textarea"
                        style="min-height: 60px"
                        value={occTranslation}
                        onInput={(e) =>
                          setOccTranslation((e.target as HTMLTextAreaElement).value)
                        }
                      />
                    </div>
                    {!isYue && (
                      <div class="field">
                        <div class="row-between">
                          <label class="field-label">{m.editSpellingParts}</label>
                          <button
                            type="button"
                            class="btn btn-sm"
                            onClick={() => setOccParts((p) => [...p, ''])}
                          >
                            {m.addPart}
                          </button>
                        </div>
                        {occParts.map((part, idx) => (
                          <div key={idx} class="row">
                            <input
                              class="input"
                              style="flex: 1"
                              value={part}
                              onInput={(e) => {
                                const v = (e.target as HTMLInputElement).value
                                setOccParts((prev) =>
                                  prev.map((x, i) => (i === idx ? v : x))
                                )
                              }}
                            />
                            {occParts.length > 1 && (
                              <button
                                type="button"
                                class="btn btn-sm"
                                onClick={() =>
                                  setOccParts((prev) =>
                                    prev.filter((_, i) => i !== idx)
                                  )
                                }
                              >
                                {m.deleteShort}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {entry.dict && (
                      <div class="field">
                        <label class="field-label">{m.editSensesLabel}</label>
                        <div class="stack-sm" style="gap: 4px">
                          {entry.dict.items.map((item) =>
                            item.defs.map((def, defIdx) => {
                              const checked = occSenses.some(
                                (s) =>
                                  s.entryId === item.entryId && s.defIndex === defIdx
                              )
                              const posLabel =
                                formatDictItemPos(item, uiLang) || item.hw
                              return (
                                <label
                                  key={`${item.entryId}-${defIdx}`}
                                  class="sense-option small"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      setOccSenses((prev) =>
                                        checked
                                          ? prev.filter(
                                              (s) =>
                                                !(
                                                  s.entryId === item.entryId &&
                                                  s.defIndex === defIdx
                                                )
                                            )
                                          : [
                                              ...prev,
                                              {
                                                entryId: item.entryId,
                                                defIndex: defIdx,
                                                text: def
                                              }
                                            ]
                                      )
                                    }}
                                  />
                                  <span>
                                    [{posLabel}] {def}
                                  </span>
                                </label>
                              )
                            })
                          )}
                        </div>
                      </div>
                    )}

                    <div class="field">
                      <label class="field-label">{m.editNoteLabel}</label>
                      <textarea
                        class="textarea"
                        style="min-height: 60px"
                        value={occNote}
                        onInput={(e) =>
                          setOccNote((e.target as HTMLTextAreaElement).value)
                        }
                      />
                    </div>

                    <div class="row" style="justify-content: flex-end">
                      <button
                        type="button"
                        class="btn btn-sm"
                        onClick={() => setEditingOccId(null)}
                      >
                        {m.cancel}
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        onClick={() => void saveEditOcc()}
                      >
                        {m.saveOccBtn}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      <ConfirmDialog
        open={confirmReset}
        title={m.resetToNewTitle}
        message={m.resetToNewConfirm}
        confirmLabel={m.confirmReset}
        onConfirm={() => void handleResetToNew()}
        onCancel={() => setConfirmReset(false)}
      />

      <ConfirmDialog
        open={confirmDeleteEntry}
        title={m.deleteEntryTitle}
        message={m.deleteEntryConfirm(entry.key)}
        confirmLabel={m.confirmDelete}
        danger
        onConfirm={() => void handleDeleteEntry()}
        onCancel={() => setConfirmDeleteEntry(false)}
      />

      {/* Last occurrence delete prompt */}
      {deletingLastOccId && (
        <div
          class="modal-backdrop"
          onClick={() => setDeletingLastOccId(null)}
        >
          <div
            class="modal-panel"
            style="max-width: 440px"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="modal-header">
              <strong>{m.deleteLastOccTitle}</strong>
            </div>
            <div class="modal-body">
              <p style="margin: 0">{m.deleteLastOccDesc}</p>
            </div>
            <div class="modal-footer" style="justify-content: flex-end">
              <button
                type="button"
                class="btn"
                onClick={() => setDeletingLastOccId(null)}
              >
                {m.cancel}
              </button>
              <button
                type="button"
                class="btn"
                onClick={() => void performDeleteOcc(deletingLastOccId)}
              >
                {m.onlyDeleteOcc}
              </button>
              <button
                type="button"
                class="btn btn-danger"
                onClick={() => {
                  setDeletingLastOccId(null)
                  void handleDeleteEntry()
                }}
              >
                {m.alsoDeleteEntry}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
