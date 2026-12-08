import { useEffect, useState } from 'preact/hooks'
import { createInitialCardState } from '../../core/review'
import type {
  DictData,
  Entry,
  MwDictSource,
  Occurrence,
  OccurrenceSense
} from '../../core/types'
import { lookupMerriamWebster, MW_SOURCE_LABELS } from '../../dict/mw'
import {
  deleteEntry,
  getEntriesByWordbookAndKey,
  getEntry,
  mergeEntriesInSameWordbook,
  moveEntryToWordbook,
  saveEntry
} from '../../storage/repo'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { HighlightedContext } from '../components/HighlightedContext'
import { ManualDictEditor } from '../components/ManualDictEditor'
import { navigate } from '../router'
import {
  playAudioUrl,
  refreshAppState,
  settingsSignal,
  showToast,
  wordbooksSignal
} from '../state'

interface EntryDetailPageProps {
  entryId: string
}

function formatDateTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`
}

export function EntryDetailPage({ entryId }: EntryDetailPageProps) {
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

  if (loading) {
    return <div class="card muted">加载中…</div>
  }

  if (!entry) {
    return (
      <div class="card stack-sm">
        <strong>找不到该生词条目</strong>
        <button type="button" class="btn" onClick={() => navigate('/')}>
          返回单词本
        </button>
      </div>
    )
  }

  const wordbooks = wordbooksSignal.value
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

  // --- Key edit with duplicate check ---
  const handleSaveKeyClick = async () => {
    const clean = keyInput.trim().toLowerCase()
    if (!clean) {
      showToast('条目键不能为空。')
      return
    }
    const matches = (await getEntriesByWordbookAndKey(entry.wordbookId, clean)).filter(
      (m) => m.id !== entry.id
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
    showToast('已更新条目键。')
  }

  const handleKeepIndependentKey = async () => {
    const clean = keyInput.trim().toLowerCase()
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
    showToast('已更新条目键并保持独立条目。')
  }

  const handleMergeIntoTarget = async (targetId: string) => {
    const merged = await mergeEntriesInSameWordbook(entry.id, targetId)
    await refreshAppState()
    setKeyConflictTargets([])
    showToast('已合并到已有条目。')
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
    showToast('已移动到目标单词本。')
    navigate(`/entries/${encodeURIComponent(moved.id)}`)
  }

  const handleConfirmMove = async (mergeTargetId?: string) => {
    const moved = await moveEntryToWordbook(entry.id, moveTargetWbId, mergeTargetId)
    await refreshAppState()
    setMoveConflictTargets([])
    showToast(mergeTargetId ? '已移动并合并到目标条目。' : '已移动到目标单词本（保持独立）。')
    navigate(`/entries/${encodeURIComponent(moved.id)}`)
  }

  // --- Re-query / Manual dict ---
  const handleRequery = async (forcedSource?: MwDictSource) => {
    const q = queryInput.trim().toLowerCase()
    if (!q) return
    setRequerying(true)
    try {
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
          res.dict.source === 'manual' ? '手动释义' : MW_SOURCE_LABELS[res.dict.source]
        showToast(`已更新词典释义（${srcLabel}）。`)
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
            ? `未精确匹配，建议词：${res.suggestions.slice(0, 5).join('、')}`
            : '韦氏词典查无此词。'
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
    showToast('已保存手动释义。')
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
    showToast('已重置为新词。')
  }

  // --- Delete entry ---
  const handleDeleteEntry = async () => {
    const wbId = entry.wordbookId
    await deleteEntry(entry.id)
    await refreshAppState()
    setConfirmDeleteEntry(false)
    showToast('已删除该生词条目。')
    navigate(`/wordbooks/${encodeURIComponent(wbId)}`)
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
    const cleanParts = occParts.map((p) => p.trim()).filter(Boolean)
    if (cleanParts.length === 0) {
      showToast('拼写答案至少需要保留一段。')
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
        spellingParts: cleanParts,
        senses: occSenses.length > 0 ? occSenses : undefined,
        updatedAt: now
      }
    })
    const updated: Entry = { ...entry, occurrences: nextOccurrences }
    await saveEntry(updated, true)
    await refreshAppState()
    setEntry(updated)
    setEditingOccId(null)
    showToast('已更新出处信息。')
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
    showToast('已删除该出处。')
  }

  const primaryAudio = entry.dict?.items.find((i) => i.audioUrl)?.audioUrl
  const hasLearnersKey = Boolean(settingsSignal.value.mwKey.trim())
  const hasCollegiateKey = Boolean((settingsSignal.value.mwCollegiateKey ?? '').trim())
  const hasBothKeys = hasLearnersKey && hasCollegiateKey

  return (
    <div class="stack">
      <div class="row-between">
        <button
          type="button"
          class="btn btn-sm"
          onClick={() => navigate(`/wordbooks/${encodeURIComponent(entry.wordbookId)}`)}
        >
          ← 返回列表
        </button>
        <button
          type="button"
          class="btn btn-sm btn-danger-outline"
          onClick={() => setConfirmDeleteEntry(true)}
        >
          删除条目
        </button>
      </div>

      {/* Header: Entry key + wordbook move */}
      <div class="card stack-sm">
        <div class="row-between">
          {!editingKey ? (
            <div class="row">
              <h1 class="page-title">{entry.key}</h1>
              {primaryAudio && (
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => playAudioUrl(primaryAudio)}
                >
                  发音
                </button>
              )}
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setEditingKey(true)}
              >
                修改条目键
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
                保存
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
                取消
              </button>
            </div>
          )}

          <div class="row">
            {entry.status === 'pending' && (
              <span class="badge badge-warning">待补查</span>
            )}
            {entry.status === 'notfound' && (
              <span class="badge badge-danger">查无</span>
            )}
          </div>
        </div>

        {keyConflictTargets.length > 0 && (
          <div class="alert alert-warning stack-sm">
            <div>
              当前单词本中已存在相同条目键「{keyInput.trim().toLowerCase()}」，请选择处理方式：
            </div>
            <div class="row">
              {keyConflictTargets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  class="btn btn-sm btn-primary"
                  onClick={() => void handleMergeIntoTarget(t.id)}
                >
                  合并到已有条目（{t.occurrences.filter((o) => !o.deleted).length} 处出处）
                </button>
              ))}
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => void handleKeepIndependentKey()}
              >
                保持独立
              </button>
            </div>
          </div>
        )}

        <div class="row">
          <span class="small muted">所属单词本：</span>
          <select
            class="select"
            style="width: auto"
            value={moveTargetWbId}
            onChange={(e) =>
              setMoveTargetWbId((e.target as HTMLSelectElement).value)
            }
          >
            {wordbooks.map((wb) => (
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
              移动到此单词本
            </button>
          )}
        </div>

        {moveConflictTargets.length > 0 && (
          <div class="alert alert-warning stack-sm">
            <div>目标单词本中已有相同条目键「{entry.key}」，请选择：</div>
            <div class="row">
              {moveConflictTargets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  class="btn btn-sm btn-primary"
                  onClick={() => void handleConfirmMove(t.id)}
                >
                  合并到目标条目（{t.occurrences.filter((o) => !o.deleted).length} 处出处）
                </button>
              ))}
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => void handleConfirmMove()}
              >
                保持独立移动
              </button>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setMoveConflictTargets([])}
              >
                取消
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Dictionary Info */}
      <div class="card stack-sm">
        <div class="row-between">
          <div class="row">
            <h2 class="section-title" style="margin: 0">词典信息</h2>
            {entry.dict && (
              <span class="badge badge-primary">
                {entry.dict.source === 'manual'
                  ? '手动释义'
                  : MW_SOURCE_LABELS[entry.dict.source]}
              </span>
            )}
          </div>
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => setShowManualDict((v) => !v)}
          >
            手动录入 / 编辑释义
          </button>
        </div>

        <div class="row">
          <input
            class="input"
            style="flex: 1"
            value={queryInput}
            placeholder="查词字符串"
            onInput={(e) => setQueryInput((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            class="btn btn-sm"
            disabled={requerying}
            onClick={() => void handleRequery()}
          >
            {requerying ? '查询中…' : '重新查词'}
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
                ? "改用 Learner's"
                : '改用 Collegiate'}
            </button>
          )}
        </div>

        {showManualDict && (
          <ManualDictEditor
            initialHeadword={entry.key}
            initialDict={entry.dict}
            onSave={(d) => void handleSaveManualDict(d)}
            onCancel={() => setShowManualDict(false)}
          />
        )}

        {!entry.dict ? (
          <div class="small muted">
            {entry.status === 'pending'
              ? '当前为待补查状态。'
              : '韦氏词典查无此词，可改查询词重查或手动录入释义。'}
          </div>
        ) : (
          <div class="stack-sm">
            {selectedSensesAll.length > 0 && !expandAllDefs ? (
              <>
                <div class="small muted">已勾选义项：</div>
                <ul style="margin: 0; padding-left: 20px">
                  {selectedSensesAll.map((s, idx) => (
                    <li key={idx}>{s.text}</li>
                  ))}
                </ul>
                <div>
                  <button
                    type="button"
                    class="btn btn-sm"
                    onClick={() => setExpandAllDefs(true)}
                  >
                    展开全部释义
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
                    <div class="row-between">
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
                    <ol style="margin: 6px 0 0; padding-left: 20px">
                      {item.defs.map((d, i) => (
                        <li key={i} class="small">
                          {d}
                        </li>
                      ))}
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
                      仅看已勾选释义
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
          <h2 class="section-title" style="margin: 0">复习状态</h2>
          <div class="row small">
            <span class="badge badge-primary">
              阶段：{entry.card.stage === 'spelling' ? '拼写卡' : '认读卡'}
            </span>
            <span class="badge">连续认识：{entry.card.streak} 次</span>
            <span class="muted">
              {entry.card.fsrs.reps === 0
                ? '尚未学习（新词）'
                : `下次复习：${formatDateTime(entry.card.fsrs.due)}`}
            </span>
          </div>
        </div>
        <button
          type="button"
          class="btn btn-sm"
          onClick={() => setConfirmReset(true)}
        >
          重置为新词
        </button>
      </div>

      {/* Occurrences */}
      <div class="stack-sm">
        <h2 class="section-title">出处列表（{activeOccurrences.length}）</h2>
        {activeOccurrences.length === 0 ? (
          <div class="card small muted">
            暂无出处（复习认读卡时「提示」按钮不可用，拼写卡答案退回条目键）。
          </div>
        ) : (
          activeOccurrences.map((occ) => {
            const isEditing = editingOccId === occ.id
            return (
              <div key={occ.id} class="card stack-sm">
                <div class="row-between">
                  <div class="row">
                    {occ.source.label && (
                      <span class="badge badge-primary">{occ.source.label}</span>
                    )}
                    {occ.source.kind === 'external' && (
                      <span class="badge">外部来源：{occ.source.app}</span>
                    )}
                    <span class="small muted">{formatDateTime(occ.createdAt)}</span>
                  </div>
                  <div class="row">
                    {!isEditing && (
                      <button
                        type="button"
                        class="btn btn-sm"
                        onClick={() => startEditOcc(occ)}
                      >
                        编辑
                      </button>
                    )}
                    <button
                      type="button"
                      class="btn btn-sm btn-danger-outline"
                      onClick={() => void handleRequestDeleteOcc(occ.id)}
                    >
                      删除出处
                    </button>
                  </div>
                </div>

                <div style="line-height: 1.7">
                  <HighlightedContext context={occ.context} ranges={occ.ranges} />
                </div>

                {!isEditing ? (
                  <>
                    {occ.translation && (
                      <div class="small muted">译文：{occ.translation}</div>
                    )}
                    <div class="small">
                      <span class="muted">拼写答案：</span>
                      <code>{occ.spellingParts.join(' | ')}</code>
                    </div>
                    {occ.senses && occ.senses.length > 0 && (
                      <div class="small">
                        <span class="muted">已勾选义项：</span>
                        {occ.senses.map((s) => s.text).join('；')}
                      </div>
                    )}
                    {occ.note && <div class="small">笔记：{occ.note}</div>}
                  </>
                ) : (
                  <div class="stack-sm" style="padding-top: 8px; border-top: 1px solid var(--border)">
                    <div class="field">
                      <label class="field-label">来源标签</label>
                      <input
                        class="input"
                        value={occLabel}
                        onInput={(e) =>
                          setOccLabel((e.target as HTMLInputElement).value)
                        }
                      />
                    </div>
                    <div class="field">
                      <label class="field-label">参考译文</label>
                      <textarea
                        class="textarea"
                        style="min-height: 60px"
                        value={occTranslation}
                        onInput={(e) =>
                          setOccTranslation((e.target as HTMLTextAreaElement).value)
                        }
                      />
                    </div>
                    <div class="field">
                      <div class="row-between">
                        <label class="field-label">拼写答案分段</label>
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => setOccParts((p) => [...p, ''])}
                        >
                          + 加一段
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
                              删
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    {entry.dict && (
                      <div class="field">
                        <label class="field-label">勾选义项</label>
                        <div class="stack-sm" style="gap: 4px">
                          {entry.dict.items.map((item) =>
                            item.defs.map((def, defIdx) => {
                              const checked = occSenses.some(
                                (s) =>
                                  s.entryId === item.entryId && s.defIndex === defIdx
                              )
                              return (
                                <label
                                  key={`${item.entryId}-${defIdx}`}
                                  class="small"
                                  style="display: flex; gap: 6px; align-items: flex-start"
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
                                    [{item.fl || item.hw}] {def}
                                  </span>
                                </label>
                              )
                            })
                          )}
                        </div>
                      </div>
                    )}

                    <div class="field">
                      <label class="field-label">笔记</label>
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
                        取消
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        onClick={() => void saveEditOcc()}
                      >
                        保存出处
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
        title="重置为新词"
        message="确定要重置该词条的复习记录，将其恢复为「认读阶段、新词」状态吗？"
        confirmLabel="确认重置"
        onConfirm={() => void handleResetToNew()}
        onCancel={() => setConfirmReset(false)}
      />

      <ConfirmDialog
        open={confirmDeleteEntry}
        title="删除词条"
        message={`确定要删除词条「${entry.key}」吗？`}
        confirmLabel="确认删除"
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
              <strong>删除最后一条出处</strong>
            </div>
            <div class="modal-body">
              <p style="margin: 0">
                这是该词条的最后一条出处，是否同时删除该词条？（选「仅删除出处」将保留无出处的词条，复习时「提示」不可用。）
              </p>
            </div>
            <div class="modal-footer" style="justify-content: flex-end">
              <button
                type="button"
                class="btn"
                onClick={() => setDeletingLastOccId(null)}
              >
                取消
              </button>
              <button
                type="button"
                class="btn"
                onClick={() => void performDeleteOcc(deletingLastOccId)}
              >
                仅删除出处
              </button>
              <button
                type="button"
                class="btn btn-danger"
                onClick={() => {
                  setDeletingLastOccId(null)
                  void handleDeleteEntry()
                }}
              >
                同时删除词条
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
