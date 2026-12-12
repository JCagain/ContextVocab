import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  advanceReviewQueue,
  applyReviewGrade,
  buildReviewQueue,
  checkSpelling,
  computeSpellingDiff,
  getEntryJyutping,
  getSpellingAnswerParts,
  maskContextForSpelling,
  maskDefinitionForSpelling,
  pickNextOccurrence,
  type ReviewQueueMode,
  type SpellingCheckResult
} from '../../core/review'
import {
  getEntryLang,
  type Entry,
  type Occurrence,
  type ReviewGrade
} from '../../core/types'
import { formatDictItemPos } from '../../core/wordshkTags'
import { useI18n } from '../../i18n'
import { saveEntry } from '../../storage/repo'
import { currentRoute, navigate } from '../router'
import { HomePage } from './HomePage'
import { ExtraRefsHost } from '../components/ExtraRefsHost'
import { HighlightedContext } from '../components/HighlightedContext'
import { vocabUIConfigSignal, type JumpToSourceState } from '../config'
import {
  entriesSignal,
  playAudioUrl,
  refreshAppState,
  settingsSignal,
  wordbooksSignal
} from '../state'

export interface ReviewPageProps {
  initialWordbookId?: string
  renderExtraRefs?: (occurrence: Occurrence) => ComponentChildren
  onJumpToSource?: (occurrence: Occurrence) => void
  getJumpToSourceState?: (occurrence: Occurrence) => JumpToSourceState | null
}

export function ReviewPage(props: ReviewPageProps) {
  const route = currentRoute.value
  const mode = route.page === 'review' ? route.mode : undefined
  const wordbookId = props.initialWordbookId ?? (route.page === 'review' ? route.wordbookId : undefined)
  if (!mode) return <HomePage initialReviewWordbookId={wordbookId} />
  return <ReviewSession key={JSON.stringify([mode, wordbookId])}
    {...props} initialWordbookId={wordbookId} mode={mode} />
}

function ReviewSession({
  mode,
  initialWordbookId,
  renderExtraRefs,
  onJumpToSource,
  getJumpToSourceState
}: ReviewPageProps & { mode: ReviewQueueMode }) {
  const { lang: uiLang, m } = useI18n()
  const uiConfig = vocabUIConfigSignal.value
  const effectiveRenderExtraRefs = renderExtraRefs ?? uiConfig.renderExtraRefs
  const effectiveOnJumpToSource = onJumpToSource ?? uiConfig.onJumpToSource
  const effectiveGetJumpToSourceState =
    getJumpToSourceState ?? uiConfig.getJumpToSourceState
  const wordbooks = wordbooksSignal.value
  const [selectedScopeIds] = useState(() => initialWordbookId ? [initialWordbookId] : settingsSignal.value.reviewScopeIds)
  const [queue, setQueue] = useState<Entry[]>(() =>
    buildReviewQueue(wordbooks, entriesSignal.value, selectedScopeIds, mode)
  )

  // Card UI state
  const [currentOcc, setCurrentOcc] = useState<Occurrence | undefined>(undefined)
  const [hintShown, setHintShown] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [provisionalGrade, setProvisionalGrade] = useState<ReviewGrade | null>(null)
  const [expandAllDefs, setExpandAllDefs] = useState(false)
  const [expandAllOccs, setExpandAllOccs] = useState(false)

  // Spelling state (English Stage 2)
  const [spellingInputs, setSpellingInputs] = useState<string[]>([])
  const [spellingResult, setSpellingResult] = useState<SpellingCheckResult | null>(null)

  const lastOccMapRef = useRef<Map<string, string>>(new Map())
  const reviewedThisSession = useRef(new Map<string, Entry>())

  const wbNameMap = useMemo(
    () => new Map(wordbooks.map((w) => [w.id, w.name])),
    [wordbooks]
  )

  const prepareCard = (entry: Entry | undefined) => {
    setHintShown(false)
    setFlipped(false)
    setProvisionalGrade(null)
    setExpandAllDefs(false)
    setExpandAllOccs(false)
    setSpellingResult(null)
    if (!entry) {
      setCurrentOcc(undefined)
      setSpellingInputs([])
      return
    }
    const lastId = lastOccMapRef.current.get(entry.id)
    const picked = pickNextOccurrence(entry.occurrences, lastId)
    if (picked) {
      lastOccMapRef.current.set(entry.id, picked.id)
    }
    setCurrentOcc(picked)
    const parts = getSpellingAnswerParts(entry, picked)
    setSpellingInputs(parts.map(() => ''))
  }

  const currentEntry = queue[0]
  useLayoutEffect(() => {
    prepareCard(currentEntry)
  }, [currentEntry])

  const commitGradeAndAdvance = async (grade: ReviewGrade) => {
    const current = queue[0]
    if (!current) return
    const commitNow = Date.now()
    const nextCard = applyReviewGrade(
      current.card,
      grade,
      settingsSignal.value.fsrs,
      commitNow,
      true
    )
    const updatedEntry: Entry = {
      ...current,
      card: nextCard
    }
    await saveEntry(updatedEntry, true)
    await refreshAppState()

    setQueue(advanceReviewQueue(queue, updatedEntry, reviewedThisSession.current, mode, Date.now()))
  }

  if (queue.length === 0) {
    return (
      <div class="card stack" style="text-align: center; padding: 36px 20px">
        <h2 style="margin: 0">{m.sessionDoneTitle}</h2>
        <p class="muted" style="margin: 0">
          {m.sessionDoneDesc}
        </p>
        <div class="row" style="justify-content: center">
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => navigate('/wordbooks')}
          >
            {m.backToWordbooks}
          </button>
        </div>
      </div>
    )
  }

  const entry = queue[0]
  const isYue = getEntryLang(entry) === 'yue'
  const jyutping = isYue ? getEntryJyutping(entry) : ''
  const activeOccurrences = entry.occurrences.filter((o) => !o.deleted)
  const audioUrl = isYue
    ? undefined
    : entry.dict?.items.find((i) => i.audioUrl)?.audioUrl
  const ipa = isYue ? undefined : entry.dict?.items.find((i) => i.ipa)?.ipa
  const isMultiScope = selectedScopeIds?.length !== 1
  const answerParts = getSpellingAnswerParts(entry, currentOcc)

  const stageBadgeText = isYue
    ? entry.card.stage === 'spelling'
      ? m.stageYue2Card
      : m.stageYue1Card
    : entry.card.stage === 'spelling'
      ? m.stageEn2Card
      : m.stageEn1Card

  const renderBackContent = () => {
    const hasSelectedSenses = Boolean(currentOcc?.senses && currentOcc.senses.length > 0)
    return (
      <div
        class="stack"
        style="margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border)"
      >
        {/* Headword + Pronunciation + Audio */}
        <div class="row-between">
          <div class="row">
            <strong style="font-size: 1.35rem">{entry.key}</strong>
            {isYue
              ? jyutping && <span class="muted">{jyutping}</span>
              : ipa && <span class="muted">/{ipa}/</span>}
          </div>
          {!isYue && audioUrl && (
            <button
              type="button"
              class="btn btn-sm"
              onClick={() => playAudioUrl(audioUrl)}
            >
              {m.pronounce}
            </button>
          )}
        </div>

        {/* Definitions */}
        <div class="stack-sm">
          {!entry.dict ? (
            <div class="muted">
              {entry.status === 'pending' ? m.statusPending : m.statusNotfound}
            </div>
          ) : hasSelectedSenses && !expandAllDefs ? (
            <>
              <ul style="margin: 0; padding-left: 20px">
                {currentOcc!.senses!.map((s, idx) => {
                  const matchedItem = entry.dict?.items.find(
                    (it) => it.entryId === s.entryId
                  )
                  const eg = matchedItem?.examples?.[s.defIndex]
                  return (
                    <li key={idx}>
                      <div>{s.text}</div>
                      {eg && (
                        <div
                          class="small muted"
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
            <div class="stack-sm">
              {entry.dict.items.map((item) => {
                const posLabel = formatDictItemPos(item, uiLang)
                return (
                  <div key={item.entryId}>
                    <div class="row" style="gap: 6px">
                      <strong>{item.hw}</strong>
                      {posLabel && <span class="badge">{posLabel}</span>}
                      {item.unreviewed && (
                        <span class="badge badge-warning">{m.badgeUnreviewed}</span>
                      )}
                    </div>
                    <ol style="margin: 4px 0 0; padding-left: 20px">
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
                )
              })}
              {hasSelectedSenses && (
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
            </div>
          )}
        </div>

        {/* Current occurrence */}
        {currentOcc && (() => {
          const jumpState =
            currentOcc.source.kind === 'external' && effectiveOnJumpToSource
              ? effectiveGetJumpToSourceState
                ? effectiveGetJumpToSourceState(currentOcc)
                : {}
              : null
          return (
            <div class="card stack-sm" style="background: var(--surface-subtle)">
              {(currentOcc.source.label ||
                (currentOcc.source.kind === 'external' &&
                  effectiveOnJumpToSource &&
                  jumpState !== null)) && (
                <div class="row-between">
                  <div class="row">
                    {currentOcc.source.label && (
                      <span class="badge badge-primary">
                        {currentOcc.source.label}
                      </span>
                    )}
                  </div>
                  {currentOcc.source.kind === 'external' &&
                    effectiveOnJumpToSource &&
                    jumpState !== null && (
                      <div class="row">
                        <button
                          type="button"
                          class="btn btn-sm"
                          disabled={Boolean(jumpState.disabled)}
                          title={jumpState.reason}
                          onClick={() => effectiveOnJumpToSource(currentOcc)}
                        >
                          {m.jumpToSourceBtn}
                        </button>
                        {jumpState.disabled && jumpState.reason && (
                          <span class="small muted">{jumpState.reason}</span>
                        )}
                      </div>
                    )}
                </div>
              )}
              <div style="line-height: 1.7">
                <HighlightedContext
                  context={currentOcc.context}
                  ranges={currentOcc.ranges}
                />
              </div>
              {currentOcc.translation && (
                <div class="small muted">{currentOcc.translation}</div>
              )}
              {currentOcc.source.kind === 'external' &&
                effectiveRenderExtraRefs && (
                  <ExtraRefsHost
                    key={currentOcc.id}
                    occurrence={currentOcc}
                    renderExtraRefs={effectiveRenderExtraRefs}
                  />
                )}
              {currentOcc.note && (
                <div class="small">
                  {m.notePrefix}
                  {currentOcc.note}
                </div>
              )}
            </div>
          )
        })()}

        {/* All occurrences collapsible */}
        {activeOccurrences.length > 1 && (
          <div class="stack-sm">
            <button
              type="button"
              class="btn btn-sm"
              style="align-self: flex-start"
              onClick={() => setExpandAllOccs((v) => !v)}
            >
              {expandAllOccs
                ? m.collapseAllOccs
                : m.expandAllOccs(activeOccurrences.length)}
            </button>
            {expandAllOccs && (
              <div class="stack-sm">
                {activeOccurrences.map((occ) => {
                  const occJumpState =
                    occ.source.kind === 'external' && effectiveOnJumpToSource
                      ? effectiveGetJumpToSourceState
                        ? effectiveGetJumpToSourceState(occ)
                        : {}
                      : null
                  return (
                    <div
                      key={occ.id}
                      class="card stack-sm"
                      style="padding: 10px 12px"
                    >
                      {(occ.source.label ||
                        (occ.source.kind === 'external' &&
                          effectiveOnJumpToSource &&
                          occJumpState !== null)) && (
                        <div class="row-between">
                          <div class="row">
                            {occ.source.label && (
                              <span class="badge">{occ.source.label}</span>
                            )}
                          </div>
                          {occ.source.kind === 'external' &&
                            effectiveOnJumpToSource &&
                            occJumpState !== null && (
                              <div class="row">
                                <button
                                  type="button"
                                  class="btn btn-sm"
                                  disabled={Boolean(occJumpState.disabled)}
                                  title={occJumpState.reason}
                                  onClick={() => effectiveOnJumpToSource(occ)}
                                >
                                  {m.jumpToSourceBtn}
                                </button>
                                {occJumpState.disabled && occJumpState.reason && (
                                  <span class="small muted">
                                    {occJumpState.reason}
                                  </span>
                                )}
                              </div>
                            )}
                        </div>
                      )}
                      <div class="small">
                        <HighlightedContext
                          context={occ.context}
                          ranges={occ.ranges}
                        />
                      </div>
                      {occ.translation && (
                        <div class="small muted">{occ.translation}</div>
                      )}
                      {occ.source.kind === 'external' &&
                        effectiveRenderExtraRefs && (
                          <ExtraRefsHost
                            key={occ.id}
                            occurrence={occ}
                            renderExtraRefs={effectiveRenderExtraRefs}
                          />
                        )}
                      {occ.note && (
                        <div class="small">
                          {m.notePrefix}
                          {occ.note}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  const renderRecognitionButtons = () => {
    if (flipped) {
      return (
        <>
          {renderBackContent()}
          <div class="row" style="justify-content: center; margin-top: 12px">
            <button
              type="button"
              class="btn btn-lg btn-primary"
              onClick={() =>
                void commitGradeAndAdvance(provisionalGrade ?? 'good')
              }
            >
              {m.nextBtn}
            </button>
            {(provisionalGrade === 'good' || provisionalGrade === 'hard') && (
              <button
                type="button"
                class="btn btn-lg btn-danger-outline"
                onClick={() => void commitGradeAndAdvance('again')}
              >
                {m.markForgotBtn}
              </button>
            )}
          </div>
        </>
      )
    }

    if (!hintShown) {
      return (
        <div class="row" style="justify-content: center; margin-top: 8px">
          <button
            type="button"
            class="btn btn-lg btn-primary"
            onClick={() => {
              setProvisionalGrade('good')
              setFlipped(true)
            }}
          >
            {m.knowBtn}
          </button>
          <button
            type="button"
            class="btn btn-lg"
            disabled={!currentOcc}
            onClick={() => setHintShown(true)}
          >
            {m.hintBtn}
          </button>
        </div>
      )
    }

    return (
      <div class="row" style="justify-content: center; margin-top: 8px">
        <button
          type="button"
          class="btn btn-lg btn-primary"
          onClick={() => {
            setProvisionalGrade('hard')
            setFlipped(true)
          }}
        >
          {m.rememberedBtn}
        </button>
        <button
          type="button"
          class="btn btn-lg btn-danger-outline"
          onClick={() => {
            setProvisionalGrade('again')
            setFlipped(true)
          }}
        >
          {m.forgotBtn}
        </button>
      </div>
    )
  }

  return (
    <div class="stack">
      {/* Top status bar */}
      <div class="row-between">
        <div class="row">
          <span class="badge badge-primary">
            {m.remainingCount(queue.length)}
          </span>
          <span class="badge">{stageBadgeText}</span>
          {isMultiScope && wbNameMap.get(entry.wordbookId) && (
            <span class="badge">{wbNameMap.get(entry.wordbookId)}</span>
          )}
        </div>
        <button
          type="button"
          class="btn btn-sm"
          onClick={() => navigate('/wordbooks')}
        >
          {m.exitReview}
        </button>
      </div>

      {/* Cantonese Cards (Stage 1: Hanzi+Jyutping, Stage 2: Jyutping-only recognition, NO TTS) */}
      {isYue && (
        <div class="review-card stack">
          {entry.card.stage === 'recognition' ? (
            <>
              <div class="review-headword">{entry.key}</div>
              {jyutping && (
                <div class="muted" style="text-align: center; font-size: 1.05rem">
                  {jyutping}
                </div>
              )}
              {hintShown && currentOcc && !flipped && (
                <div class="card stack-sm" style="background: var(--surface-subtle)">
                  {currentOcc.source.label && (
                    <span
                      class="badge badge-primary"
                      style="align-self: flex-start"
                    >
                      {currentOcc.source.label}
                    </span>
                  )}
                  <div style="line-height: 1.7">
                    <HighlightedContext
                      context={currentOcc.context}
                      ranges={currentOcc.ranges}
                    />
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div class="review-headword">{jyutping || entry.key}</div>
              {hintShown && currentOcc && !flipped && (
                <div class="card stack-sm" style="background: var(--surface-subtle)">
                  {currentOcc.source.label && (
                    <span
                      class="badge badge-primary"
                      style="align-self: flex-start"
                    >
                      {currentOcc.source.label}
                    </span>
                  )}
                  <div style="white-space: pre-wrap; line-height: 1.7">
                    {maskContextForSpelling(currentOcc.context, currentOcc.ranges)}
                  </div>
                </div>
              )}
            </>
          )}
          {renderRecognitionButtons()}
        </div>
      )}

      {/* English Stage 1: Recognition Card */}
      {!isYue && entry.card.stage === 'recognition' && (
        <div class="review-card stack">
          <div class="review-headword">{entry.key}</div>

          {audioUrl && (
            <div style="text-align: center">
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => playAudioUrl(audioUrl)}
              >
                {m.pronounce}
              </button>
            </div>
          )}

          {hintShown && currentOcc && !flipped && (
            <div class="card stack-sm" style="background: var(--surface-subtle)">
              {currentOcc.source.label && (
                <span class="badge badge-primary" style="align-self: flex-start">
                  {currentOcc.source.label}
                </span>
              )}
              <div style="line-height: 1.7">
                <HighlightedContext
                  context={currentOcc.context}
                  ranges={currentOcc.ranges}
                />
              </div>
            </div>
          )}

          {renderRecognitionButtons()}
        </div>
      )}

      {/* English Stage 2: Spelling Card */}
      {!isYue && entry.card.stage === 'spelling' && (
        <div class="review-card stack">
          {!flipped ? (
            <>
              {currentOcc?.translation && (
                <div style="font-weight: 600">{currentOcc.translation}</div>
              )}

              {currentOcc && (
                <div class="card stack-sm" style="background: var(--surface-subtle)">
                  {currentOcc.source.label && (
                    <span class="badge badge-primary" style="align-self: flex-start">
                      {currentOcc.source.label}
                    </span>
                  )}
                  <div style="white-space: pre-wrap; line-height: 1.7">
                    {maskContextForSpelling(currentOcc.context, currentOcc.ranges)}
                  </div>
                </div>
              )}

              {/* Masked definition */}
              <div class="small muted">
                {(() => {
                  const defsToShow =
                    currentOcc?.senses && currentOcc.senses.length > 0
                      ? currentOcc.senses.map((s) => s.text)
                      : entry.dict?.items[0]?.defs[0]
                        ? [entry.dict.items[0].defs[0]]
                        : []
                  if (defsToShow.length === 0) {
                    return entry.status === 'pending'
                      ? m.statusPending
                      : m.statusNotfound
                  }
                  return defsToShow.map((d, i) => (
                    <div key={i}>
                      {maskDefinitionForSpelling(d, entry.key, answerParts)}
                    </div>
                  ))
                })()}
              </div>

              {audioUrl && (
                <div>
                  <button
                    type="button"
                    class="btn btn-sm"
                    onClick={() => playAudioUrl(audioUrl)}
                  >
                    {m.pronounce}
                  </button>
                </div>
              )}

              {/* Inputs */}
              <form
                class="stack-sm"
                onSubmit={(e) => {
                  e.preventDefault()
                  const res = checkSpelling(spellingInputs, answerParts)
                  setSpellingResult(res)
                  setProvisionalGrade(res.correct ? 'easy' : 'good')
                  setFlipped(true)
                }}
              >
                <div class="row">
                  {answerParts.map((_, idx) => (
                    <input
                      key={idx}
                      class="input"
                      style="flex: 1; min-width: 120px"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellcheck={false}
                      autoComplete="off"
                      placeholder={
                        answerParts.length > 1
                          ? m.spellingPartPlaceholder(idx + 1)
                          : m.spellingInputPlaceholder
                      }
                      value={spellingInputs[idx] ?? ''}
                      onInput={(e) => {
                        const val = (e.target as HTMLInputElement).value
                        setSpellingInputs((prev) =>
                          prev.map((x, i) => (i === idx ? val : x))
                        )
                      }}
                    />
                  ))}
                </div>
                <div class="row" style="justify-content: center; margin-top: 8px">
                  <button type="submit" class="btn btn-lg btn-primary">
                    {m.submitBtn}
                  </button>
                  <button
                    type="button"
                    class="btn btn-lg btn-danger-outline"
                    onClick={() => {
                      setSpellingResult(null)
                      setProvisionalGrade('again')
                      setFlipped(true)
                    }}
                  >
                    {m.forgotBtn}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              {/* Spelling result feedback */}
              {spellingResult?.correct ? (
                <div
                  class="alert"
                  style="background: var(--success-soft); color: var(--success); border-color: #bbf7d0"
                >
                  <strong>{m.spellingCorrect}</strong>：{answerParts.join(' / ')}
                </div>
              ) : spellingResult ? (
                <div class="alert alert-danger stack-sm">
                  <div>
                    <strong>{m.correctAnswerLabel}</strong>
                    {answerParts.join(' / ')}
                  </div>
                  <div>
                    <strong>{m.yourInputLabel}</strong>
                    {spellingResult.partResults.map((pr, pIdx) => (
                      <span key={pIdx} style="margin-right: 8px">
                        {pIdx > 0 && ' / '}
                        {pr.input.trim() === '' ? (
                          <span class="spelling-diff-bad">{m.emptyInput}</span>
                        ) : (
                          computeSpellingDiff(pr.input, pr.expected).map(
                            (dc, cIdx) => (
                              <span
                                key={cIdx}
                                class={dc.isDiff ? 'spelling-diff-bad' : ''}
                              >
                                {dc.char}
                              </span>
                            )
                          )
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div class="alert alert-warning">
                  <strong>{m.markedForgotPrefix}</strong> · {m.correctAnswerLabel}
                  {answerParts.join(' / ')}
                </div>
              )}

              {renderBackContent()}

              <div class="row" style="justify-content: center; margin-top: 12px">
                <button
                  type="button"
                  class="btn btn-lg btn-primary"
                  onClick={() =>
                    void commitGradeAndAdvance(provisionalGrade ?? 'good')
                  }
                >
                  {m.nextBtn}
                </button>
                {spellingResult && !spellingResult.correct && (
                  <button
                    type="button"
                    class="btn btn-lg btn-danger-outline"
                    onClick={() => void commitGradeAndAdvance('again')}
                  >
                    {m.markForgotBtn}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
