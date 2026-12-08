import { useEffect, useState } from 'preact/hooks'
import { createInitialCardState } from '../../core/review'
import type {
  DictData,
  Entry,
  EntryStatus,
  MwDictSource,
  Occurrence,
  OccurrenceSense
} from '../../core/types'
import { lookupMerriamWebster, MW_SOURCE_LABELS, type LookupOutcome } from '../../dict/mw'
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

export interface LookupModalProps {
  open: boolean
  mode: 'lookup' | 'direct-pending'
  context: string
  ranges: [number, number][]
  surface: string[]
  initialSpellingParts: string[]
  initialQuery: string
  sourceLabel?: string
  translation?: string
  onSaved: (wordbookName: string) => void
  onClose: () => void
}

function summarizeSenses(entry: Entry): string {
  const texts: string[] = []
  for (const occ of entry.occurrences) {
    if (occ.deleted || !occ.senses) continue
    for (const s of occ.senses) {
      if (!texts.includes(s.text)) texts.push(s.text)
    }
  }
  if (texts.length > 0) return texts.slice(0, 2).join('；')
  const firstDef = entry.dict?.items[0]?.defs[0]
  return firstDef || '（无释义摘要）'
}

export function LookupModal({
  open,
  mode,
  context,
  ranges,
  surface,
  initialSpellingParts,
  initialQuery,
  sourceLabel,
  translation,
  onSaved,
  onClose
}: LookupModalProps) {
  const [query, setQuery] = useState(initialQuery)
  const [loading, setLoading] = useState(false)
  const [outcome, setOutcome] = useState<LookupOutcome | null>(null)
  const [manualDict, setManualDict] = useState<DictData | null>(null)
  const [showManualEditor, setShowManualEditor] = useState(false)
  const [selectedSenses, setSelectedSenses] = useState<OccurrenceSense[]>([])

  const [wordbookId, setWordbookId] = useState('')
  const [creatingWb, setCreatingWb] = useState(false)
  const [newWbName, setNewWbName] = useState('')
  const [newWbError, setNewWbError] = useState('')

  const [entryKey, setEntryKey] = useState(initialQuery)
  const [matchingEntries, setMatchingEntries] = useState<Entry[]>([])
  const [saveMode, setSaveMode] = useState<'append' | 'new'>('append')
  const [targetEntryId, setTargetEntryId] = useState<string>('')

  const [spellingParts, setSpellingParts] = useState<string[]>(initialSpellingParts)
  const [note, setNote] = useState('')
  const [quotaAlert, setQuotaAlert] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Initialize wordbook and trigger lookup when modal opens
  useEffect(() => {
    if (!open) return
    setQuery(initialQuery)
    setEntryKey(initialQuery)
    setSpellingParts(initialSpellingParts)
    setNote('')
    setSelectedSenses([])
    setManualDict(null)
    setShowManualEditor(false)
    setOutcome(null)
    setQuotaAlert(null)

    void (async () => {
      let wbs = wordbooksSignal.value
      if (wbs.length === 0) {
        const def = await ensureDefaultWordbook()
        await refreshAppState()
        wbs = [def]
      }
      const lastId = settingsSignal.value.lastWordbookId
      const validLast = wbs.find((w) => w.id === lastId)
      setWordbookId(validLast ? validLast.id : wbs[0].id)

      if (mode === 'lookup') {
        await runLookup(initialQuery)
      }
    })()
  }, [open, initialQuery, mode])

  // Check duplicate key in selected wordbook
  useEffect(() => {
    if (!open || !wordbookId || !entryKey.trim()) {
      setMatchingEntries([])
      return
    }
    void (async () => {
      const matches = await getEntriesByWordbookAndKey(
        wordbookId,
        entryKey.trim().toLowerCase()
      )
      setMatchingEntries(matches)
      if (matches.length > 0) {
        setSaveMode('append')
        setTargetEntryId(matches[0].id)
      } else {
        setSaveMode('new')
        setTargetEntryId('')
      }
    })()
  }, [open, wordbookId, entryKey])

  async function runLookup(q: string, forcedSource?: MwDictSource) {
    const cleanQ = q.trim()
    if (!cleanQ) return
    setLoading(true)
    setManualDict(null)
    setShowManualEditor(false)
    setSelectedSenses([])
    try {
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
        setQuotaAlert(
          `今日韦氏 API 用量已达 ${res.todayTotal}/1000 次，接近每日免费额度上限。`
        )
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
  const hasBothKeys = hasLearnersKey && hasCollegiateKey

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
      const created = await createWordbook(newWbName)
      await refreshAppState()
      setWordbookId(created.id)
      setCreatingWb(false)
      setNewWbName('')
    } catch (err) {
      setNewWbError(err instanceof Error ? err.message : '创建单词本失败。')
    }
  }

  const handleSave = async () => {
    const cleanKey = entryKey.trim().toLowerCase()
    if (!cleanKey) {
      showToast('条目键不能为空。')
      return
    }
    const cleanParts = spellingParts.map((p) => p.trim()).filter(Boolean)
    if (cleanParts.length === 0) {
      showToast('拼写答案至少需要保留一段。')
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

      const newOccurrence: Occurrence = {
        id: crypto.randomUUID(),
        context,
        ranges,
        surface,
        spellingParts: cleanParts,
        translation: translation?.trim() || undefined,
        source: {
          kind: 'manual',
          label: sourceLabel?.trim() || undefined
        },
        senses: selectedSenses.length > 0 ? selectedSenses : undefined,
        note: note.trim(),
        createdAt: now,
        updatedAt: now
      }

      if (saveMode === 'append' && matchingEntries.length > 0) {
        const target =
          matchingEntries.find((m) => m.id === targetEntryId) ?? matchingEntries[0]
        const updatedEntry: Entry = {
          ...target,
          occurrences: [...target.occurrences, newOccurrence],
          // If target was pending/notfound and we now have dict, upgrade it
          dict: target.dict ?? activeDict,
          status: target.status === 'ok' ? 'ok' : status,
          metaUpdatedAt: !target.dict && activeDict ? now : target.metaUpdatedAt
        }
        await saveEntry(updatedEntry, true)
      } else {
        const freshEntry: Entry = {
          id: crypto.randomUUID(),
          wordbookId,
          key: cleanKey,
          status,
          query: query.trim().toLowerCase() || cleanKey,
          dict: activeDict,
          metaUpdatedAt: now,
          occurrences: [newOccurrence],
          card: createInitialCardState(now),
          createdAt: now
        }
        await saveEntry(freshEntry, true)
      }

      // Update lastWordbookId
      const currentSettings = settingsSignal.value
      if (currentSettings.lastWordbookId !== wordbookId) {
        await saveSyncedSettings(
          {
            ...currentSettings,
            lastWordbookId: wordbookId,
            prefsUpdatedAt: now
          },
          true
        )
      }

      await refreshAppState()
      const wbName =
        wordbooksSignal.value.find((w) => w.id === wordbookId)?.name ?? '默认单词本'
      onSaved(wbName)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div class="modal-backdrop drawer-mobile" onClick={onClose}>
      <div class="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <strong>{mode === 'direct-pending' ? '直接保存（待补查）' : '查词与保存'}</strong>
          <button type="button" class="btn btn-sm" onClick={onClose}>
            关闭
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
                placeholder="输入英文单词或短语"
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
                {loading ? '查询中…' : '重查'}
              </button>
            </div>

            {mode === 'direct-pending' && !outcome && !manualDict && (
              <div class="alert alert-info">
                将保存为「待补查」状态，联网且配置韦氏密钥后会自动补查释义；也可点上方「重查」或下方手动录入。
              </div>
            )}

            {outcome?.kind === 'error' && !manualDict && (
              <div class="alert alert-warning">{outcome.message}</div>
            )}

            {outcome?.kind === 'suggestions' && !manualDict && (
              <div class="stack-sm">
                <div class="alert">未精确匹配，可点选拼写建议重查，或直接保存（记为查无）/ 手动录入：</div>
                <div class="row">
                  {outcome.suggestions.slice(0, 12).map((sug) => (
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
                韦氏词典查无此词。可修改查询词重查、手动录入释义，或直接保存（记为「查无」）。
              </div>
            )}

            {activeDict && !showManualEditor && (
              <div class="stack-sm">
                {outcome?.kind === 'ok' &&
                  outcome.fallbackFrom === 'mw-learners' &&
                  activeDict.source === 'mw-collegiate' && (
                    <div class="alert alert-info small">
                      Learner's 词典未收录此词，已自动使用 Collegiate 词典补查。
                    </div>
                  )}
                <div class="row-between">
                  <span class="small muted">
                    勾选本次语境对应的释义（可多选，也可不选；完整结果仍保留）
                  </span>
                  <div class="row">
                    {activeDict.source === 'manual' ? (
                      <span class="badge badge-primary">手动释义</span>
                    ) : (
                      <span class="badge badge-primary">
                        {MW_SOURCE_LABELS[activeDict.source]}
                      </span>
                    )}
                    {hasBothKeys && activeDict.source === 'mw-learners' && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={loading || !query.trim()}
                        onClick={() => void runLookup(query, 'mw-collegiate')}
                      >
                        改用 Collegiate 查
                      </button>
                    )}
                    {hasBothKeys && activeDict.source === 'mw-collegiate' && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={loading || !query.trim()}
                        onClick={() => void runLookup(query, 'mw-learners')}
                      >
                        改用 Learner's 查
                      </button>
                    )}
                  </div>
                </div>
                {activeDict.items.map((item) => (
                  <div key={item.entryId} class="card" style="padding: 10px 12px">
                    <div class="row-between" style="margin-bottom: 6px">
                      <div class="row">
                        <strong>{item.hw}</strong>
                        {item.fl && <span class="badge">{item.fl}</span>}
                        {item.ipa && <span class="small muted">/{item.ipa}/</span>}
                      </div>
                      {item.audioUrl && (
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => playAudioUrl(item.audioUrl)}
                        >
                          发音
                        </button>
                      )}
                    </div>
                    <div class="stack-sm" style="gap: 4px">
                      {item.defs.map((def, defIdx) => {
                        const checked = selectedSenses.some(
                          (s) => s.entryId === item.entryId && s.defIndex === defIdx
                        )
                        return (
                          <label
                            key={defIdx}
                            style="display: flex; align-items: flex-start; gap: 8px; cursor: pointer; font-size: 0.9rem"
                          >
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
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!showManualEditor ? (
              <div>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => setShowManualEditor(true)}
                >
                  手动录入释义
                </button>
              </div>
            ) : (
              <ManualDictEditor
                initialHeadword={entryKey || query}
                initialDict={activeDict}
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
              <label class="field-label">存入单词本</label>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setCreatingWb((v) => !v)}
              >
                + 新建单词本
              </button>
            </div>
            <select
              class="select"
              value={wordbookId}
              onChange={(e) => setWordbookId((e.target as HTMLSelectElement).value)}
            >
              {wordbooksSignal.value.map((wb) => (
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
                    placeholder="输入新单词本名称"
                    value={newWbName}
                    onInput={(e) => setNewWbName((e.target as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="btn btn-sm btn-primary"
                    onClick={() => void handleCreateWordbook()}
                  >
                    创建
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 3. Entry Key + Duplicate handling */}
          <div class="field">
            <label class="field-label">条目键</label>
            <input
              class="input"
              value={entryKey}
              onInput={(e) => setEntryKey((e.target as HTMLInputElement).value)}
            />
            {matchingEntries.length > 0 && (
              <div class="card stack-sm" style="background: var(--primary-soft); padding: 10px 12px">
                <span class="small" style="font-weight: 600">
                  该单词本中已有 {matchingEntries.length} 条同键词条：
                </span>
                <div class="row">
                  <label style="display: flex; align-items: center; gap: 6px; font-size: 0.88rem">
                    <input
                      type="radio"
                      name="saveMode"
                      checked={saveMode === 'append'}
                      onChange={() => setSaveMode('append')}
                    />
                    追加到已有条目
                  </label>
                  <label style="display: flex; align-items: center; gap: 6px; font-size: 0.88rem">
                    <input
                      type="radio"
                      name="saveMode"
                      checked={saveMode === 'new'}
                      onChange={() => setSaveMode('new')}
                    />
                    作为新条目单独保存
                  </label>
                </div>
                {saveMode === 'append' && (
                  <div class="stack-sm" style="gap: 6px">
                    {matchingEntries.map((m) => {
                      const activeOccCount = m.occurrences.filter((o) => !o.deleted).length
                      return (
                        <label
                          key={m.id}
                          style="display: flex; align-items: flex-start; gap: 8px; font-size: 0.85rem; cursor: pointer"
                        >
                          <input
                            type="radio"
                            name="targetEntry"
                            checked={targetEntryId === m.id}
                            onChange={() => setTargetEntryId(m.id)}
                          />
                          <span>
                            <strong>{m.key}</strong>（{activeOccCount} 处出处）—{' '}
                            <span class="muted">{summarizeSenses(m)}</span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. Spelling parts */}
          <div class="field">
            <div class="row-between">
              <label class="field-label">拼写答案分段（可微调）</label>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setSpellingParts((prev) => [...prev, ''])}
              >
                + 加一段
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
                      删除
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* 5. Note */}
          <div class="field">
            <label class="field-label">笔记（可选）</label>
            <textarea
              class="textarea"
              style="min-height: 70px"
              placeholder="记录搭配、语气或记忆要点"
              value={note}
              onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
            />
          </div>
        </div>

        <div class="modal-footer">
          {activeDict?.source === 'mw-collegiate' ? (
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
              取消
            </button>
            <button
              type="button"
              class="btn btn-primary"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
