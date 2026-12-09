import { useEffect, useMemo, useState } from 'preact/hooks'
import {
  buildSelectionFromTokens,
  detectContextLang,
  extractTokens,
  normalizeContext,
  tokenizeCantoneseContext,
  tokenizeContext,
  type CantoneseSegMode,
  type CantoneseWordMatcher
} from '../../core/tokenize'
import {
  MAX_CONTEXT_LENGTH,
  MAX_SELECTED_TOKENS,
  type TargetLang
} from '../../core/types'
import { ensureWordshkIndex } from '../../dict/wordshk'
import { useI18n } from '../../i18n'
import { saveSyncedSettings } from '../../storage/repo'
import { LookupModal } from '../components/LookupModal'
import { refreshAppState, settingsSignal, showToast } from '../state'

export function AddPage() {
  const { m } = useI18n()
  const [rawContext, setRawContext] = useState('')
  const [contextLang, setContextLang] = useState<TargetLang>('en')
  const [segMode, setSegMode] = useState<CantoneseSegMode>('word')
  const [whkMatcher, setWhkMatcher] = useState<CantoneseWordMatcher | null>(null)
  const [whkLoading, setWhkLoading] = useState(false)

  const [sourceLabel, setSourceLabel] = useState('')
  const [translation, setTranslation] = useState('')
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])

  const [modalMode, setModalMode] = useState<'lookup' | 'direct-pending' | null>(null)

  useEffect(() => {
    if (contextLang !== 'yue' || whkMatcher) return
    let cancelled = false
    setWhkLoading(true)
    void ensureWordshkIndex()
      .then((matcher) => {
        if (!cancelled) {
          setWhkMatcher(matcher)
        }
      })
      .catch(() => {
        // Fallback to single-char segmentation silently if index fails to load
      })
      .finally(() => {
        if (!cancelled) setWhkLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [contextLang, whkMatcher])

  const normalized = useMemo(() => normalizeContext(rawContext), [rawContext])
  const charCount = normalized.length
  const isTooLong = charCount > MAX_CONTEXT_LENGTH
  const isEmpty = charCount === 0
  const isValidContext = !isEmpty && !isTooLong

  const segments = useMemo(() => {
    if (!isValidContext) return []
    if (contextLang === 'yue') {
      return tokenizeCantoneseContext(normalized, segMode, whkMatcher ?? undefined)
    }
    return tokenizeContext(normalized)
  }, [normalized, isValidContext, contextLang, segMode, whkMatcher])

  const tokens = useMemo(() => extractTokens(segments), [segments])
  const selection = useMemo(
    () => buildSelectionFromTokens(normalized, tokens, selectedIndices, contextLang),
    [normalized, tokens, selectedIndices, contextLang]
  )

  const savedLabels = settingsSignal.value.savedLabels.items
  const trimmedLabel = sourceLabel.trim()
  const canSaveNewLabel =
    trimmedLabel.length > 0 && !savedLabels.includes(trimmedLabel)

  const isOfflineOrNoKey =
    contextLang === 'en' &&
    ((typeof navigator !== 'undefined' && !navigator.onLine) ||
      (!settingsSignal.value.mwKey.trim() &&
        !(settingsSignal.value.mwCollegiateKey ?? '').trim()))

  const handleContextChange = (nextRaw: string) => {
    const wasEmpty = rawContext.trim().length === 0
    if (wasEmpty && nextRaw.trim().length > 0) {
      setContextLang(detectContextLang(nextRaw))
    }
    setRawContext(nextRaw)
    if (selectedIndices.length > 0) {
      setSelectedIndices([])
    }
  }

  const handleSwitchLang = (nextLang: TargetLang) => {
    if (nextLang === contextLang) return
    setContextLang(nextLang)
    setSelectedIndices([])
  }

  const toggleToken = (tokenIndex: number) => {
    setSelectedIndices((prev) => {
      if (prev.includes(tokenIndex)) {
        return prev.filter((i) => i !== tokenIndex)
      }
      if (prev.length >= MAX_SELECTED_TOKENS) {
        showToast(m.maxSelectedToast(MAX_SELECTED_TOKENS))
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
    showToast(m.savedLabelToast(trimmedLabel))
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
        <h1 class="page-title">{m.addTitle}</h1>
        {rawContext.length > 0 && (
          <button type="button" class="btn btn-sm" onClick={handleClearAll}>
            {m.clearAndNext}
          </button>
        )}
      </div>

      {/* 1. Context textarea */}
      <div class="card stack-sm">
        <div class="row-between">
          <div class="row" style="gap: 8px">
            <label class="field-label" htmlFor="context-input">
              {contextLang === 'yue' ? m.contextInputLabelYue : m.contextInputLabelEn}
            </label>
            <div class="row" style="gap: 4px">
              <button
                type="button"
                class={`btn btn-sm ${contextLang === 'en' ? 'btn-primary' : ''}`}
                onClick={() => handleSwitchLang('en')}
              >
                {m.langEn}
              </button>
              <button
                type="button"
                class={`btn btn-sm ${contextLang === 'yue' ? 'btn-primary' : ''}`}
                onClick={() => handleSwitchLang('yue')}
              >
                {m.langYue}
              </button>
            </div>
          </div>
          <span class={`small ${isTooLong ? 'badge badge-danger' : 'muted'}`}>
            {charCount} / {MAX_CONTEXT_LENGTH}
          </span>
        </div>
        <textarea
          id="context-input"
          class="textarea"
          placeholder={
            contextLang === 'yue' ? m.contextPlaceholderYue : m.contextPlaceholderEn
          }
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
            {m.contextTooLong(charCount, MAX_CONTEXT_LENGTH)}
          </div>
        )}
        {isEmpty && rawContext.length > 0 && (
          <div class="alert alert-warning">{m.contextWhitespaceOnly}</div>
        )}

        {/* 2. Optional auxiliary info */}
        <div class="stack-sm" style="padding-top: 6px">
          <div class="field">
            <label class="field-label">{m.sourceLabelOptional}</label>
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
                  <option value="">{m.selectSavedLabel}</option>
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
                placeholder={m.sourceLabelPlaceholder}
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
                  {m.saveAsCommonLabel}
                </button>
              )}
            </div>
          </div>

          <div class="field">
            <label class="field-label">{m.translationOptional}</label>
            <textarea
              class="textarea"
              style="min-height: 70px"
              placeholder={m.translationPlaceholder}
              value={translation}
              onInput={(e) =>
                setTranslation((e.target as HTMLTextAreaElement).value)
              }
            />
          </div>
        </div>
      </div>

      {/* 3. Interactive token selection area */}
      {isValidContext && (
        <div class="stack-sm">
          <div class="row-between">
            <div class="row" style="gap: 8px">
              <strong class="small">
                {contextLang === 'yue'
                  ? m.selectTokensHintYue
                  : m.selectTokensHintEn}
              </strong>
              {contextLang === 'yue' && (
                <div class="row" style="gap: 4px">
                  <button
                    type="button"
                    class={`btn btn-sm ${segMode === 'word' ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setSegMode('word')
                      setSelectedIndices([])
                    }}
                  >
                    {m.segModeWord}
                  </button>
                  <button
                    type="button"
                    class={`btn btn-sm ${segMode === 'char' ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setSegMode('char')
                      setSelectedIndices([])
                    }}
                  >
                    {m.segModeChar}
                  </button>
                  {whkLoading && (
                    <span class="small muted">{m.dictLoadingHint}</span>
                  )}
                </div>
              )}
            </div>
            <span class="small muted">{m.selectedCount(selectedIndices.length)}</span>
          </div>
          <div class="token-area" role="region" aria-label={m.tokenRegionAria}>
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
              {m.clearSelection}
            </button>
            {isOfflineOrNoKey && (
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setModalMode('direct-pending')}
              >
                {m.directSavePending}
              </button>
            )}
            <button
              type="button"
              class="btn btn-sm btn-primary"
              onClick={() => setModalMode('lookup')}
            >
              {m.lookupBtn}
            </button>
          </div>
        </div>
      )}

      <LookupModal
        open={modalMode !== null}
        mode={modalMode ?? 'lookup'}
        lang={contextLang}
        context={normalized}
        ranges={selection.ranges}
        surface={selection.surface}
        initialSpellingParts={selection.spellingParts}
        initialQuery={selection.query}
        sourceLabel={sourceLabel}
        translation={translation}
        onSaved={({ wordbookName }) => {
          setModalMode(null)
          setSelectedIndices([])
          showToast(m.savedToWordbookToast(wordbookName))
        }}
        onClose={() => setModalMode(null)}
      />
    </div>
  )
}
