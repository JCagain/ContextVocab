import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { createInitialCardState } from '../../core/review'
import {
  buildSpellingPartsFromRanges,
  detectContextLang
} from '../../core/tokenize'
import {
  DAILY_MW_HARD_LIMIT,
  getWordbookLang,
  type DictData,
  type Entry,
  type EntryStatus,
  type MwDictSource,
  type Occurrence,
  type OccurrenceSense,
  type OccurrenceSource,
  type TargetLang
} from '../../core/types'
import { formatDictItemPos } from '../../core/wordshkTags'
import {
  lookupMerriamWebster,
  MW_SOURCE_LABELS,
  type LookupOutcome
} from '../../dict/mw'
import { lookupWordshk, type WordshkLookupOutcome } from '../../dict/wordshk'
import { useI18n } from '../../i18n'
import {
  createWordbook,
  ensureDefaultWordbook,
  getEntriesByWordbookAndKey,
  saveEntry,
  saveSyncedSettings
} from '../../storage/repo'
import {
  playAudioUrl,
  refreshAppState,
  settingsSignal,
  showToast,
  wordbooksSignal
} from '../state'
import { ManualDictEditor } from './ManualDictEditor'

export interface LookupModalSlotContext {
  translation: string
  setTranslation: (next: string) => void
  source: OccurrenceSource
  setSource: (
    next: OccurrenceSource | ((prev: OccurrenceSource) => OccurrenceSource)
  ) => void
}

export interface LookupSaveResult {
  wordbookId: string
  wordbookName: string
  entry: Entry
  occurrence: Occurrence
  mode: 'append' | 'new'
}

export interface LookupModalProps {
  open: boolean
  sessionId?: number
  mode?: 'lookup' | 'direct-pending'
  lang?: TargetLang
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts?: string[]
  initialSpellingParts?: string[]
  query?: string
  initialQuery?: string
  source?: OccurrenceSource
  sourceLabel?: string
  translation?: string
  renderSlot?: (ctx: LookupModalSlotContext) => ComponentChildren
  onSaved?: (result: LookupSaveResult) => void
  onClose: () => void
}

export function resolveLookupModalDefaults(params: {
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts?: string[]
  initialSpellingParts?: string[]
  query?: string
  initialQuery?: string
  lang?: TargetLang
  source?: OccurrenceSource
  sourceLabel?: string
  translation?: string
  mode?: 'lookup' | 'direct-pending'
}): {
  mode: 'lookup' | 'direct-pending'
  lang: TargetLang
  spellingParts: string[]
  query: string
  source: OccurrenceSource
  translation: string
} {
  const effectiveLang = params.lang ?? detectContextLang(params.context)
  const effectiveSpellingParts =
    params.spellingParts ??
    params.initialSpellingParts ??
    buildSpellingPartsFromRanges(
      params.context,
      params.ranges,
      params.surface,
      effectiveLang
    )
  const defaultQuery =
    effectiveLang === 'yue'
      ? params.surface.join('').trim()
      : params.surface.join(' ').trim().toLowerCase()
  const effectiveQuery = (
    params.query ??
    params.initialQuery ??
    defaultQuery
  ).trim()
  const effectiveSource: OccurrenceSource = params.source ?? {
    kind: 'manual',
    label: params.sourceLabel?.trim() || undefined
  }
  return {
    mode: params.mode ?? 'lookup',
    lang: effectiveLang,
    spellingParts: effectiveSpellingParts,
    query: effectiveQuery,
    source: effectiveSource,
    translation: params.translation ?? ''
  }
}

type CombinedLookupOutcome =
  | LookupOutcome
  | WordshkLookupOutcome
  | { kind: 'error'; reason?: string; message: string }

function summarizeSenses(entry: Entry, noDefText: string): string {
  const texts: string[] = []
  for (const occ of entry.occurrences) {
    if (occ.deleted || !occ.senses) continue
    for (const s of occ.senses) {
      if (!texts.includes(s.text)) texts.push(s.text)
    }
  }
  if (texts.length > 0) return texts.slice(0, 2).join('；')
  const firstDef = entry.dict?.items[0]?.defs[0]
  return firstDef || noDefText
}

export function LookupModal({
  open,
  sessionId,
  mode: rawMode,
  lang: rawLang,
  context,
  ranges,
  surface,
  spellingParts: propSpellingParts,
  initialSpellingParts,
  query: propQuery,
  initialQuery,
  source: propSource,
  sourceLabel,
  translation: propTranslation,
  renderSlot,
  onSaved,
  onClose
}: LookupModalProps) {
  const resolved = resolveLookupModalDefaults({
    context,
    ranges,
    surface,
    spellingParts: propSpellingParts,
    initialSpellingParts,
    query: propQuery,
    initialQuery,
    lang: rawLang,
    source: propSource,
    sourceLabel,
    translation: propTranslation,
    mode: rawMode
  })
  const mode = resolved.mode
  const lang = resolved.lang

  const { lang: uiLang, m } = useI18n()
  const [query, setQuery] = useState(resolved.query)
  const [loading, setLoading] = useState(false)
  const [outcome, setOutcome] = useState<CombinedLookupOutcome | null>(null)
  const [manualDict, setManualDict] = useState<DictData | null>(null)
  const [showManualEditor, setShowManualEditor] = useState(false)
  const [selectedSenses, setSelectedSenses] = useState<OccurrenceSense[]>([])

  const [wordbookId, setWordbookId] = useState('')
  const [creatingWb, setCreatingWb] = useState(false)
  const [newWbName, setNewWbName] = useState('')
  const [newWbError, setNewWbError] = useState('')

  const [entryKey, setEntryKey] = useState(resolved.query)
  const [matchingEntries, setMatchingEntries] = useState<Entry[]>([])
  const [saveMode, setSaveMode] = useState<'append' | 'new'>('append')
  const [targetEntryId, setTargetEntryId] = useState<string>('')

  const [spellingParts, setSpellingParts] = useState<string[]>(
    resolved.spellingParts
  )
  const [draftTranslation, setDraftTranslation] = useState<string>(
    resolved.translation
  )
  const [draftSource, setDraftSource] = useState<OccurrenceSource>(resolved.source)
  const [note, setNote] = useState('')
  const [quotaAlert, setQuotaAlert] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const activeSessionKeyRef = useRef<string | null>(null)
  const rangesKey = ranges.map((r) => `${r[0]}:${r[1]}`).join(',')
  const selectionSessionKey = `${sessionId ?? 0}|${mode}|${lang}|${context}|${rangesKey}|${resolved.query}`

  const scopedWordbooks = wordbooksSignal.value.filter(
    (wb) => getWordbookLang(wb) === lang
  )

  useEffect(() => {
    if (!open) {
      activeSessionKeyRef.current = null
      return
    }
    if (activeSessionKeyRef.current === selectionSessionKey) {
      return
    }
    activeSessionKeyRef.current = selectionSessionKey

    setQuery(resolved.query)
    setEntryKey(resolved.query)
    setSpellingParts(resolved.spellingParts)
    setDraftTranslation(resolved.translation)
    setDraftSource(resolved.source)
    setNote('')
    setSelectedSenses([])
    setManualDict(null)
    setShowManualEditor(false)
    setOutcome(null)
    setQuotaAlert(null)

    void (async () => {
      let wbs = wordbooksSignal.value.filter((wb) => getWordbookLang(wb) === lang)
      if (wbs.length === 0) {
        const defaultName =
          lang === 'yue' ? m.defaultWordbookYue : m.defaultWordbookEn
        const def = await ensureDefaultWordbook(lang, defaultName)
        await refreshAppState()
        wbs = [def]
      }
      const lastId =
        lang === 'yue'
          ? settingsSignal.value.lastYueWordbookId
          : settingsSignal.value.lastWordbookId
      const validLast = wbs.find((w) => w.id === lastId)
      setWordbookId(validLast ? validLast.id : wbs[0].id)

      if (mode === 'lookup') {
        await runLookup(resolved.query)
      }
    })()
  }, [open, selectionSessionKey])

  // Check duplicate key in selected wordbook
  useEffect(() => {
    const cleanKey = lang === 'yue' ? entryKey.trim() : entryKey.trim().toLowerCase()
    if (!open || !wordbookId || !cleanKey) {
      setMatchingEntries([])
      return
    }
    void (async () => {
      const matches = await getEntriesByWordbookAndKey(wordbookId, cleanKey)
      setMatchingEntries(matches)
      if (matches.length > 0) {
        setSaveMode('append')
        setTargetEntryId(matches[0].id)
      } else {
        setSaveMode('new')
        setTargetEntryId('')
      }
    })()
  }, [open, wordbookId, entryKey, lang])

  async function runLookup(q: string, forcedSource?: MwDictSource) {
    const cleanQ = q.trim()
    if (!cleanQ) return
    setLoading(true)
    setManualDict(null)
    setShowManualEditor(false)
    setSelectedSenses([])
    try {
      if (lang === 'yue') {
        const res = await lookupWordshk(cleanQ)
        setOutcome(res)
        if (res.kind === 'ok') {
          setEntryKey(res.dict.headword)
        }
        return
      }

      const res = await lookupMerriamWebster(
        cleanQ,
        {
          learnersKey: settingsSignal.value.mwKey,
          collegiateKey: settingsSignal.value.mwCollegiateKey
        },
        forcedSource ? { source: forcedSource } : undefined
      )
      setOutcome(res)
      if (res.kind === 'ok') {
        setEntryKey(res.dict.headword)
      }
      if (
        (res.kind === 'ok' || res.kind === 'suggestions' || res.kind === 'notfound') &&
        res.quotaWarning
      ) {
        setQuotaAlert(m.quotaWarningBanner(res.todayTotal, DAILY_MW_HARD_LIMIT))
      }
      await refreshAppState()
    } finally {
      setLoading(false)
    }
  }

  if (!open) return null

  const activeDict: DictData | undefined =
    manualDict ?? (outcome?.kind === 'ok' ? outcome.dict : undefined)
  const hasLearnersKey = Boolean(settingsSignal.value.mwKey.trim())
  const hasCollegiateKey = Boolean((settingsSignal.value.mwCollegiateKey ?? '').trim())
  const hasBothKeys = lang === 'en' && hasLearnersKey && hasCollegiateKey

  const toggleSense = (sense: OccurrenceSense) => {
    setSelectedSenses((prev) => {
      const exists = prev.some(
        (s) => s.entryId === sense.entryId && s.defIndex === sense.defIndex
      )
      if (exists) {
        return prev.filter(
          (s) => !(s.entryId === sense.entryId && s.defIndex === sense.defIndex)
        )
      }
      return [...prev, sense]
    })
  }

  const handleCreateWordbook = async () => {
    setNewWbError('')
    try {
      const created = await createWordbook(newWbName, undefined, lang)
      await refreshAppState()
      setWordbookId(created.id)
      setCreatingWb(false)
      setNewWbName('')
    } catch (err) {
      setNewWbError(err instanceof Error ? err.message : m.createWordbookFail)
    }
  }

  const handleSave = async () => {
    const cleanKey = lang === 'yue' ? entryKey.trim() : entryKey.trim().toLowerCase()
    if (!cleanKey) {
      showToast(m.entryKeyEmpty)
      return
    }
    const cleanParts =
      lang === 'yue'
        ? [cleanKey]
        : spellingParts.map((p) => p.trim()).filter(Boolean)
    if (cleanParts.length === 0) {
      showToast(m.spellingPartsRequired)
      return
    }

    setSaving(true)
    try {
      const now = Date.now()
      let status: EntryStatus = 'pending'
      if (activeDict) {
        status = 'ok'
      } else if (
        mode === 'lookup' &&
        (outcome?.kind === 'notfound' || outcome?.kind === 'suggestions')
      ) {
        status = 'notfound'
      } else {
        status = 'pending'
      }

      const normalizedSource: OccurrenceSource =
        draftSource.kind === 'manual'
          ? { kind: 'manual', label: draftSource.label?.trim() || undefined }
          : draftSource

      const newOccurrence: Occurrence = {
        id: crypto.randomUUID(),
        context,
        ranges,
        surface,
        spellingParts: cleanParts,
        translation: draftTranslation.trim() || undefined,
        source: normalizedSource,
        senses: selectedSenses.length > 0 ? selectedSenses : undefined,
        note: note.trim(),
        createdAt: now,
        updatedAt: now
      }

      const actualSaveMode: 'append' | 'new' =
        saveMode === 'append' && matchingEntries.length > 0 ? 'append' : 'new'
      let savedEntry: Entry

      if (actualSaveMode === 'append') {
        const target =
          matchingEntries.find((mEntry) => mEntry.id === targetEntryId) ??
          matchingEntries[0]
        savedEntry = {
          ...target,
          occurrences: [...target.occurrences, newOccurrence],
          dict: target.dict ?? activeDict,
          status: target.status === 'ok' ? 'ok' : status,
          metaUpdatedAt: !target.dict && activeDict ? now : target.metaUpdatedAt
        }
        await saveEntry(savedEntry, true)
      } else {
        const normalizedQuery =
          lang === 'yue'
            ? query.trim() || cleanKey
            : query.trim().toLowerCase() || cleanKey
        savedEntry = {
          id: crypto.randomUUID(),
          wordbookId,
          ...(lang === 'yue' ? { lang: 'yue' } : {}),
          key: cleanKey,
          status,
          query: normalizedQuery,
          dict: activeDict,
          metaUpdatedAt: now,
          occurrences: [newOccurrence],
          card: createInitialCardState(now),
          createdAt: now
        }
        await saveEntry(savedEntry, true)
      }

      // Update lastWordbookId / lastYueWordbookId
      const currentSettings = settingsSignal.value
      const prefChanged =
        lang === 'yue'
          ? currentSettings.lastYueWordbookId !== wordbookId
          : currentSettings.lastWordbookId !== wordbookId
      if (prefChanged) {
        await saveSyncedSettings(
          {
            ...currentSettings,
            ...(lang === 'yue'
              ? { lastYueWordbookId: wordbookId }
              : { lastWordbookId: wordbookId }),
            prefsUpdatedAt: now
          },
          true
        )
      }

      await refreshAppState()
      const wbName =
        wordbooksSignal.value.find((w) => w.id === wordbookId)?.name ??
        (lang === 'yue' ? m.defaultWordbookYue : m.defaultWordbookEn)
      onSaved?.({
        wordbookId,
        wordbookName: wbName,
        entry: savedEntry,
        occurrence: newOccurrence,
        mode: actualSaveMode
      })
    } finally {
      setSaving(false)
    }
  }

  const getSourceBadgeText = (dict: DictData): string => {
    if (dict.source === 'manual') return m.sourceManual
    if (dict.source === 'wordshk') return m.sourceWordshk
    return MW_SOURCE_LABELS[dict.source]
  }

  return (
    <div class="modal-backdrop drawer-mobile" onClick={onClose}>
      <div class="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <div class="row" style="gap: 8px">
            <strong>
              {mode === 'direct-pending' ? m.modalTitlePending : m.modalTitleLookup}
            </strong>
            <span class="badge">
              {lang === 'yue' ? m.langBadgeYue : m.langBadgeEn}
            </span>
          </div>
          <button type="button" class="btn btn-sm" onClick={onClose}>
            {m.close}
          </button>
        </div>

        <div class="modal-body stack">
          {quotaAlert && <div class="alert alert-warning">{quotaAlert}</div>}

          {/* 1. Query + Dictionary Result */}
          <div class="stack-sm">
            <div class="row">
              <input
                class="input"
                style="flex: 1"
                value={query}
                placeholder={
                  lang === 'yue' ? m.lookupPlaceholderYue : m.lookupPlaceholderEn
                }
                onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void runLookup(query)
                  }
                }}
              />
              <button
                type="button"
                class="btn btn-primary"
                disabled={loading || !query.trim()}
                onClick={() => void runLookup(query)}
              >
                {loading ? m.searching : m.requery}
              </button>
            </div>

            {mode === 'direct-pending' && !outcome && !manualDict && (
              <div class="alert alert-info">{m.directPendingNotice}</div>
            )}

            {outcome?.kind === 'error' && !manualDict && (
              <div class="alert alert-warning">{outcome.message}</div>
            )}

            {outcome?.kind === 'suggestions' && !manualDict && (
              <div class="stack-sm">
                <div class="alert">{m.suggestionsPrompt}</div>
                <div class="row">
                  {outcome.suggestions.slice(0, 20).map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      class="btn btn-sm"
                      onClick={() => {
                        setQuery(sug)
                        void runLookup(sug)
                      }}
                    >
                      {sug}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {outcome?.kind === 'notfound' && !manualDict && (
              <div class="alert">
                {lang === 'yue' ? m.notfoundWhk : m.notfoundMw}
              </div>
            )}

            {activeDict && !showManualEditor && (
              <div class="stack-sm">
                {outcome?.kind === 'ok' &&
                  'fallbackFrom' in outcome &&
                  outcome.fallbackFrom === 'mw-learners' &&
                  activeDict.source === 'mw-collegiate' && (
                    <div class="alert alert-info small">
                      {m.collegiateFallbackNotice}
                    </div>
                  )}
                <div class="stack-sm" style="gap: 4px">
                  <div class="row">
                    <span class="badge badge-primary">
                      {getSourceBadgeText(activeDict)}
                    </span>
                    {hasBothKeys && activeDict.source === 'mw-learners' && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={loading || !query.trim()}
                        onClick={() => void runLookup(query, 'mw-collegiate')}
                      >
                        {m.switchToCollegiate}
                      </button>
                    )}
                    {hasBothKeys && activeDict.source === 'mw-collegiate' && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={loading || !query.trim()}
                        onClick={() => void runLookup(query, 'mw-learners')}
                      >
                        {m.switchToLearners}
                      </button>
                    )}
                  </div>
                  <span class="small muted">{m.selectSensesHint}</span>
                </div>
                {activeDict.items.map((item) => {
                  const posLabel = formatDictItemPos(item, uiLang)
                  return (
                    <div key={item.entryId} class="card" style="padding: 10px 12px">
                      <div class="row-between" style="margin-bottom: 6px">
                        <div class="row">
                          <strong>{item.hw}</strong>
                          {posLabel && <span class="badge">{posLabel}</span>}
                          {item.unreviewed && (
                            <span class="badge badge-warning">{m.badgeUnreviewed}</span>
                          )}
                          {item.ipa && (
                            <span class="small muted">
                              {lang === 'yue' ? item.ipa : `/${item.ipa}/`}
                            </span>
                          )}
                        </div>
                        {lang === 'en' && item.audioUrl && (
                          <button
                            type="button"
                            class="btn btn-sm"
                            onClick={() => playAudioUrl(item.audioUrl)}
                          >
                            {m.pronounce}
                          </button>
                        )}
                      </div>
                      <div class="stack-sm" style="gap: 6px">
                        {item.defs.map((def, defIdx) => {
                          const checked = selectedSenses.some(
                            (s) => s.entryId === item.entryId && s.defIndex === defIdx
                          )
                          const eg = item.examples?.[defIdx]
                          return (
                            <div key={defIdx} class="stack-sm" style="gap: 4px">
                              <label class="sense-option">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    toggleSense({
                                      entryId: item.entryId,
                                      defIndex: defIdx,
                                      text: def
                                    })
                                  }
                                />
                                <span>{def}</span>
                              </label>
                              {eg && (
                                <div
                                  class="small muted"
                                  style="padding-left: 24px; border-left: 2px solid var(--border)"
                                >
                                  <div>{eg.yue}</div>
                                  <div>{eg.eng}</div>
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {!showManualEditor ? (
              <div>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => setShowManualEditor(true)}
                >
                  {m.manualDictBtn}
                </button>
              </div>
            ) : (
              <ManualDictEditor
                initialHeadword={entryKey || query}
                initialDict={activeDict}
                lang={lang}
                onSave={(d) => {
                  setManualDict(d)
                  setEntryKey(d.headword)
                  setSelectedSenses([])
                  setShowManualEditor(false)
                }}
                onCancel={() => setShowManualEditor(false)}
              />
            )}
          </div>

          {/* 2. Target Wordbook */}
          <div class="field">
            <div class="row-between">
              <label class="field-label">{m.targetWordbook}</label>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setCreatingWb((v) => !v)}
              >
                {m.newWordbookInline}
              </button>
            </div>
            <select
              class="select"
              value={wordbookId}
              onChange={(e) => setWordbookId((e.target as HTMLSelectElement).value)}
            >
              {scopedWordbooks.map((wb) => (
                <option key={wb.id} value={wb.id}>
                  {wb.name}
                </option>
              ))}
            </select>
            {creatingWb && (
              <div class="card stack-sm" style="padding: 10px">
                {newWbError && <div class="alert alert-danger">{newWbError}</div>}
                <div class="row">
                  <input
                    class="input"
                    style="flex: 1"
                    placeholder={m.newWordbookPlaceholder}
                    value={newWbName}
                    onInput={(e) => setNewWbName((e.target as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="btn btn-sm btn-primary"
                    onClick={() => void handleCreateWordbook()}
                  >
                    {m.create}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 3. Entry Key + Duplicate handling */}
          <div class="field">
            <label class="field-label">{m.entryKeyLabel}</label>
            <input
              class="input"
              value={entryKey}
              onInput={(e) => setEntryKey((e.target as HTMLInputElement).value)}
            />
            {matchingEntries.length > 0 && (
              <div
                class="card stack-sm"
                style="background: var(--primary-soft); padding: 10px 12px"
              >
                <span class="small" style="font-weight: 600">
                  {m.duplicateEntriesNotice(matchingEntries.length)}
                </span>
                <div class="row">
                  <label style="display: flex; align-items: center; gap: 6px; font-size: 0.88rem">
                    <input
                      type="radio"
                      name="saveMode"
                      checked={saveMode === 'append'}
                      onChange={() => setSaveMode('append')}
                    />
                    {m.appendExisting}
                  </label>
                  <label style="display: flex; align-items: center; gap: 6px; font-size: 0.88rem">
                    <input
                      type="radio"
                      name="saveMode"
                      checked={saveMode === 'new'}
                      onChange={() => setSaveMode('new')}
                    />
                    {m.saveAsNewEntry}
                  </label>
                </div>
                {saveMode === 'append' && (
                  <div class="stack-sm" style="gap: 6px">
                    {matchingEntries.map((matchItem) => {
                      const activeOccCount = matchItem.occurrences.filter(
                        (o) => !o.deleted
                      ).length
                      return (
                        <label
                          key={matchItem.id}
                          class="sense-option"
                          style="font-size: 0.85rem"
                        >
                          <input
                            type="radio"
                            name="targetEntry"
                            checked={targetEntryId === matchItem.id}
                            onChange={() => setTargetEntryId(matchItem.id)}
                          />
                          <span>
                            <strong>{matchItem.key}</strong>（
                            {m.occCountLabel(activeOccCount)}）—{' '}
                            <span class="muted">
                              {summarizeSenses(matchItem, m.noDefSummary)}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. Spelling parts (English only) */}
          {lang === 'en' && (
            <div class="field">
              <div class="row-between">
                <label class="field-label">{m.spellingPartsLabel}</label>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => setSpellingParts((prev) => [...prev, ''])}
                >
                  {m.addPart}
                </button>
              </div>
              <div class="stack-sm">
                {spellingParts.map((part, idx) => (
                  <div key={idx} class="row">
                    <input
                      class="input"
                      style="flex: 1"
                      value={part}
                      onInput={(e) => {
                        const val = (e.target as HTMLInputElement).value
                        setSpellingParts((prev) =>
                          prev.map((p, i) => (i === idx ? val : p))
                        )
                      }}
                    />
                    {spellingParts.length > 1 && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        onClick={() =>
                          setSpellingParts((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        {m.delete}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Host slot (e.g. parallel reader multi-version refs) */}
          {renderSlot?.({
            translation: draftTranslation,
            setTranslation: setDraftTranslation,
            source: draftSource,
            setSource: (next) => setDraftSource(next)
          })}

          {/* 5. Note */}
          <div class="field">
            <label class="field-label">{m.noteLabel}</label>
            <textarea
              class="textarea"
              style="min-height: 70px"
              placeholder={m.notePlaceholder}
              value={note}
              onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
            />
          </div>
        </div>

        <div class="modal-footer">
          {lang === 'yue' || activeDict?.source === 'wordshk' ? (
            <a
              href="https://words.hk/base/hoifong/"
              target="_blank"
              rel="noopener noreferrer"
              class="small muted"
            >
              {m.wordshkLicenseShort}
            </a>
          ) : activeDict?.source === 'mw-collegiate' ? (
            <a
              href="https://www.merriam-webster.com/"
              target="_blank"
              rel="noopener noreferrer"
              class="small muted"
            >
              Merriam-Webster's Collegiate® Dictionary
            </a>
          ) : (
            <a
              href="https://www.learnersdictionary.com/"
              target="_blank"
              rel="noopener noreferrer"
              class="small muted"
            >
              Merriam-Webster's Learner's Dictionary
            </a>
          )}
          <div class="row">
            <button type="button" class="btn" onClick={onClose}>
              {m.cancel}
            </button>
            <button
              type="button"
              class="btn btn-primary"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? m.saving : m.save}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
