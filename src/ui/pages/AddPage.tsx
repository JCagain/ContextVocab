import { useMemo, useState } from 'preact/hooks'
import {
  buildSelectionFromTokens,
  extractTokens,
  normalizeContext,
  tokenizeContext
} from '../../core/tokenize'
import { MAX_CONTEXT_LENGTH, MAX_SELECTED_TOKENS } from '../../core/types'
import { saveSyncedSettings } from '../../storage/repo'
import { LookupModal } from '../components/LookupModal'
import { refreshAppState, settingsSignal, showToast } from '../state'

export function AddPage() {
  const [rawContext, setRawContext] = useState('')
  const [showAux, setShowAux] = useState(false)
  const [sourceLabel, setSourceLabel] = useState('')
  const [translation, setTranslation] = useState('')
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])

  const [modalMode, setModalMode] = useState<'lookup' | 'direct-pending' | null>(null)

  const normalized = useMemo(() => normalizeContext(rawContext), [rawContext])
  const charCount = normalized.length
  const isTooLong = charCount > MAX_CONTEXT_LENGTH
  const isEmpty = charCount === 0
  const isValidContext = !isEmpty && !isTooLong

  const segments = useMemo(
    () => (isValidContext ? tokenizeContext(normalized) : []),
    [normalized, isValidContext]
  )
  const tokens = useMemo(() => extractTokens(segments), [segments])
  const selection = useMemo(
    () => buildSelectionFromTokens(normalized, tokens, selectedIndices),
    [normalized, tokens, selectedIndices]
  )

  const savedLabels = settingsSignal.value.savedLabels.items
  const trimmedLabel = sourceLabel.trim()
  const canSaveNewLabel =
    trimmedLabel.length > 0 && !savedLabels.includes(trimmedLabel)

  const isOfflineOrNoKey =
    (typeof navigator !== 'undefined' && !navigator.onLine) ||
    (!settingsSignal.value.mwKey.trim() &&
      !(settingsSignal.value.mwCollegiateKey ?? '').trim())

  const handleContextChange = (nextRaw: string) => {
    setRawContext(nextRaw)
    if (selectedIndices.length > 0) {
      setSelectedIndices([])
    }
  }

  const toggleToken = (tokenIndex: number) => {
    setSelectedIndices((prev) => {
      if (prev.includes(tokenIndex)) {
        return prev.filter((i) => i !== tokenIndex)
      }
      if (prev.length >= MAX_SELECTED_TOKENS) {
        showToast(`最多选择 ${MAX_SELECTED_TOKENS} 个词`)
        return prev
      }
      return [...prev, tokenIndex]
    })
  }

  const handleSaveLabelToList = async () => {
    if (!canSaveNewLabel) return
    const current = settingsSignal.value
    const nextItems = [...current.savedLabels.items, trimmedLabel]
    await saveSyncedSettings(
      {
        ...current,
        savedLabels: {
          items: nextItems,
          updatedAt: Date.now()
        }
      },
      true
    )
    await refreshAppState()
    showToast(`已将「${trimmedLabel}」保存到常用标签。`)
  }

  const handleClearAll = () => {
    setRawContext('')
    setSourceLabel('')
    setTranslation('')
    setSelectedIndices([])
  }

  return (
    <div class="stack" style="padding-bottom: 84px">
      <div class="page-header">
        <h1 class="page-title">录入上下文与划词查词</h1>
        {rawContext.length > 0 && (
          <button type="button" class="btn btn-sm" onClick={handleClearAll}>
            清空开始下一段
          </button>
        )}
      </div>

      {/* 1. English context textarea */}
      <div class="card stack-sm">
        <div class="row-between">
          <label class="field-label" htmlFor="context-input">
            英文上下文
          </label>
          <span class={`small ${isTooLong ? 'badge badge-danger' : 'muted'}`}>
            {charCount} / {MAX_CONTEXT_LENGTH}
          </span>
        </div>
        <textarea
          id="context-input"
          class="textarea"
          placeholder="粘贴或输入英文句子、段落、台词或歌词（最多 2000 字符）…"
          value={rawContext}
          onInput={(e) =>
            handleContextChange((e.target as HTMLTextAreaElement).value)
          }
          onBlur={() => {
            if (rawContext !== normalized && normalized.length > 0) {
              setRawContext(normalized)
            }
          }}
        />
        {isTooLong && (
          <div class="alert alert-danger">
            当前内容共 {charCount} 字符，超出 {MAX_CONTEXT_LENGTH} 字符上限。请精简后再选词或保存。
          </div>
        )}
        {isEmpty && rawContext.length > 0 && (
          <div class="alert alert-warning">
            输入内容仅含空白字符，请粘贴有效英文上下文。
          </div>
        )}

        {/* 2. Collapsible optional auxiliary info */}
        <div>
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => setShowAux((v) => !v)}
          >
            {showAux ? '收起辅助信息（来源标签 / 参考译文）' : '展开辅助信息（来源标签 / 参考译文，可选）'}
          </button>
        </div>

        {showAux && (
          <div class="stack-sm" style="padding-top: 6px">
            <div class="field">
              <label class="field-label">来源标签（可选）</label>
              <div class="row">
                {savedLabels.length > 0 && (
                  <select
                    class="select"
                    style="max-width: 200px"
                    value=""
                    onChange={(e) => {
                      const val = (e.target as HTMLSelectElement).value
                      if (val) setSourceLabel(val)
                    }}
                  >
                    <option value="">选择常用标签…</option>
                    {savedLabels.map((lbl) => (
                      <option key={lbl} value={lbl}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  class="input"
                  style="flex: 1"
                  placeholder="如文章标题、剧名、笔记主题"
                  value={sourceLabel}
                  onInput={(e) =>
                    setSourceLabel((e.target as HTMLInputElement).value)
                  }
                />
                {canSaveNewLabel && (
                  <button
                    type="button"
                    class="btn btn-sm"
                    onClick={() => void handleSaveLabelToList()}
                  >
                    存为常用
                  </button>
                )}
              </div>
            </div>

            <div class="field">
              <label class="field-label">参考译文（可选）</label>
              <textarea
                class="textarea"
                style="min-height: 70px"
                placeholder="可选粘贴或填写中文译文 / 释义"
                value={translation}
                onInput={(e) =>
                  setTranslation((e.target as HTMLTextAreaElement).value)
                }
              />
            </div>
          </div>
        )}
      </div>

      {/* 3. Interactive token selection area */}
      {isValidContext && (
        <div class="stack-sm">
          <div class="row-between">
            <strong class="small">点选英文词元（支持跨行与不连续点选，最多 20 词）</strong>
            <span class="small muted">已选 {selectedIndices.length} 词</span>
          </div>
          <div class="token-area" role="region" aria-label="点选词元区">
            {segments.map((seg, idx) => {
              if (seg.type === 'text') {
                return <span key={`t-${idx}`}>{seg.text}</span>
              }
              const isSelected = selectedIndices.includes(seg.index)
              return (
                <span
                  key={`w-${seg.index}`}
                  role="button"
                  tabIndex={0}
                  class={`token-word ${isSelected ? 'selected' : ''}`}
                  onClick={() => toggleToken(seg.index)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      toggleToken(seg.index)
                    }
                  }}
                >
                  {seg.text}
                </span>
              )
            })}
          </div>
        </div>
      )}

      {/* Floating selection action bar */}
      {isValidContext && selectedIndices.length > 0 && (
        <div class="floating-bar">
          <span class="floating-preview">{selection.preview}</span>
          <div class="row">
            <button
              type="button"
              class="btn btn-sm"
              onClick={() => setSelectedIndices([])}
            >
              清空
            </button>
            {isOfflineOrNoKey && (
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setModalMode('direct-pending')}
              >
                直接保存（待补查）
              </button>
            )}
            <button
              type="button"
              class="btn btn-sm btn-primary"
              onClick={() => setModalMode('lookup')}
            >
              查词
            </button>
          </div>
        </div>
      )}

      <LookupModal
        open={modalMode !== null}
        mode={modalMode ?? 'lookup'}
        context={normalized}
        ranges={selection.ranges}
        surface={selection.surface}
        initialSpellingParts={selection.spellingParts}
        initialQuery={selection.query}
        sourceLabel={sourceLabel}
        translation={translation}
        onSaved={(wbName) => {
          setModalMode(null)
          setSelectedIndices([])
          showToast(`已存入《${wbName}》，可继续选下一个词`)
        }}
        onClose={() => setModalMode(null)}
      />
    </div>
  )
}
