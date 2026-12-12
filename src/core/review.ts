import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  type Card,
  type Grade,
  type State
} from 'ts-fsrs'
import type {
  CardState,
  Entry,
  Occurrence,
  ReviewGrade,
  SerializedFsrsCard,
  SyncedSettings,
  WordbookMeta
} from './types'

export function serializeFsrsCard(card: Card): SerializedFsrsCard {
  const serialized: SerializedFsrsCard = {
    due: card.due instanceof Date ? card.due.getTime() : Number(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state
  }
  if (card.last_review !== undefined) {
    serialized.last_review =
      card.last_review instanceof Date
        ? card.last_review.getTime()
        : Number(card.last_review)
  }
  return serialized
}

export function deserializeFsrsCard(s: SerializedFsrsCard): Card {
  const card: Card = {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsed_days,
    scheduled_days: s.scheduled_days,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state as State
  }
  if (s.last_review !== undefined) {
    card.last_review = new Date(s.last_review)
  }
  return card
}

export function createInitialCardState(now = Date.now()): CardState {
  const empty = createEmptyCard(new Date(now))
  return {
    stage: 'recognition',
    streak: 0,
    fsrs: serializeFsrsCard(empty),
    updatedAt: now
  }
}

export function gradeToFsrsRating(grade: ReviewGrade): Grade {
  switch (grade) {
    case 'easy':
      return Rating.Easy
    case 'good':
      return Rating.Good
    case 'hard':
      return Rating.Hard
    case 'again':
      return Rating.Again
  }
}

export function nextStageAndStreak(
  stage: CardState['stage'],
  streak: number,
  grade: ReviewGrade
): { stage: CardState['stage']; streak: number } {
  if (stage === 'recognition') {
    if (grade === 'good' || grade === 'easy') {
      const nextStreak = streak + 1
      if (nextStreak >= 3) {
        return { stage: 'spelling', streak: nextStreak }
      }
      return { stage: 'recognition', streak: nextStreak }
    }
    // hard or again
    return { stage: 'recognition', streak: 0 }
  }

  // stage === 'spelling'
  if (grade === 'again') {
    return { stage: 'recognition', streak: 1 }
  }
  // easy or good (misspelled) -> stay in spelling
  return { stage: 'spelling', streak }
}

export function applyReviewGrade(
  card: CardState,
  grade: ReviewGrade,
  fsrsSettings: Pick<SyncedSettings['fsrs'], 'requestRetention' | 'maximumInterval'>,
  now = Date.now(),
  enableFuzz = true
): CardState {
  const params = generatorParameters({
    enable_fuzz: enableFuzz,
    request_retention: fsrsSettings.requestRetention,
    maximum_interval: fsrsSettings.maximumInterval
  })
  const scheduler = fsrs(params)
  const currentFsrs = deserializeFsrsCard(card.fsrs)
  const rating = gradeToFsrsRating(grade)
  const result = scheduler.repeat(currentFsrs, new Date(now))
  const nextFsrsCard = result[rating].card

  const { stage, streak } = nextStageAndStreak(card.stage, card.streak, grade)

  return {
    stage,
    streak,
    fsrs: serializeFsrsCard(nextFsrsCard),
    updatedAt: now
  }
}

export type ReviewQueueMode = 'due' | 'new'

export function buildReviewQueue(
  wordbooks: WordbookMeta[],
  entries: Entry[],
  scopeIds: SyncedSettings['reviewScopeIds'],
  mode: ReviewQueueMode,
  now = Date.now(),
  randomFn: () => number = Math.random
): Entry[] {
  if (scopeIds === null) return []
  const activeWordbookIds = new Set(
    wordbooks.filter((wb) => !wb.deleted).map((wb) => wb.id)
  )

  const hasScope = Array.isArray(scopeIds) && scopeIds.length > 0
  const allowedIds = hasScope
    ? new Set(scopeIds.filter((id) => activeWordbookIds.has(id)))
    : activeWordbookIds

  const filtered = entries.filter((entry) => {
    if (entry.deleted) return false
    if (!allowedIds.has(entry.wordbookId)) return false
    if (mode === 'due') {
      return entry.card.fsrs.reps > 0 && entry.card.fsrs.due <= now
    }
    return entry.card.fsrs.reps === 0
  })

  if (mode === 'due') {
    return filtered.sort((a, b) => {
      if (a.card.fsrs.due !== b.card.fsrs.due) {
        return a.card.fsrs.due - b.card.fsrs.due
      }
      return a.createdAt - b.createdAt
    })
  }

  // Fisher-Yates shuffle for new cards
  const shuffled = filtered.slice()
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(randomFn() * (i + 1))
    const tmp = shuffled[i]
    shuffled[i] = shuffled[j]
    shuffled[j] = tmp
  }
  return shuffled
}

export function advanceReviewQueue(
  queue: Entry[], graded: Entry, reviewed: Map<string, Entry>, mode: ReviewQueueMode, now: number
): Entry[] {
  const rest = queue.slice(1)
  reviewed.set(graded.id, graded)
  const ready: Entry[] = []
  for (const [id, entry] of reviewed) {
    if (entry.card.fsrs.due <= now) {
      ready.push(entry)
      reviewed.delete(id)
    }
  }
  const insertAt = mode === 'new' ? rest.length : Math.min(3, rest.length)
  return rest.slice(0, insertAt).concat(ready, rest.slice(insertAt))
}

export function normalizeSpellingSegment(value: string): string {
  return value.trim().toLowerCase().replace(/’/g, "'")
}

export interface SpellingCheckResult {
  correct: boolean
  partResults: {
    input: string
    expected: string
    correct: boolean
  }[]
}

export function checkSpelling(
  inputs: string[],
  expectedParts: string[]
): SpellingCheckResult {
  const partResults = expectedParts.map((expected, i) => {
    const rawInput = inputs[i] ?? ''
    const isMatch =
      normalizeSpellingSegment(rawInput) === normalizeSpellingSegment(expected)
    return {
      input: rawInput,
      expected,
      correct: isMatch
    }
  })
  return {
    correct: partResults.length > 0 && partResults.every((r) => r.correct),
    partResults
  }
}

export function getSpellingAnswerParts(
  entry: Entry,
  occurrence?: Occurrence
): string[] {
  if (occurrence && !occurrence.deleted && occurrence.spellingParts.length > 0) {
    return occurrence.spellingParts
  }
  return [entry.key]
}

export function getEntryJyutping(entry: Entry): string {
  const readings: string[] = []
  const seen = new Set<string>()
  for (const item of entry.dict?.items ?? []) {
    const raw = item.ipa?.trim()
    if (!raw) continue
    for (const part of raw.split(' / ')) {
      const clean = part.trim()
      if (clean && !seen.has(clean)) {
        seen.add(clean)
        readings.push(clean)
      }
    }
  }
  return readings.join(' / ')
}

export function maskContextForSpelling(
  context: string,
  ranges: [number, number][]
): string {
  if (ranges.length === 0) return context
  const sorted = ranges
    .map(([s, e]) => [s, e] as [number, number])
    .sort((a, b) => a[0] - b[0])

  // Merge adjacent ranges separated only by whitespace so a contiguous phrase renders cleanly
  const merged: [number, number][] = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1]
    const curr = sorted[i]
    const between = context.slice(prev[1], curr[0])
    if (between.length === 0 || /^\s+$/.test(between)) {
      prev[1] = Math.max(prev[1], curr[1])
    } else {
      merged.push([curr[0], curr[1]])
    }
  }

  let result = ''
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) {
      result += context.slice(cursor, start)
    }
    result += '____'
    cursor = Math.max(cursor, end)
  }
  if (cursor < context.length) {
    result += context.slice(cursor)
  }
  return result
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function maskDefinitionForSpelling(
  def: string,
  entryKey: string,
  spellingParts: string[]
): string {
  const targets = new Set<string>()
  const addTarget = (raw: string) => {
    const trimmed = raw.trim()
    if (trimmed.length > 0) {
      targets.add(trimmed)
    }
    // Also add individual words inside multi-word phrases
    const words = trimmed.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)
    if (words) {
      for (const w of words) {
        if (w.length >= 2) {
          targets.add(w)
        }
      }
    }
  }

  addTarget(entryKey)
  for (const part of spellingParts) {
    addTarget(part)
  }

  // Sort longest first so full phrases are masked before sub-words
  const ordered = Array.from(targets).sort((a, b) => b.length - a.length)
  let masked = def
  for (const target of ordered) {
    const pattern = new RegExp(`\\b${escapeRegExp(target)}\\b`, 'gi')
    masked = masked.replace(pattern, '____')
  }
  return masked
}

export function pickNextOccurrence(
  occurrences: Occurrence[],
  lastOccurrenceId?: string,
  randomFn: () => number = Math.random
): Occurrence | undefined {
  const active = occurrences.filter((o) => !o.deleted)
  if (active.length === 0) return undefined
  if (active.length === 1) return active[0]
  const pool = lastOccurrenceId
    ? active.filter((o) => o.id !== lastOccurrenceId)
    : active
  const candidates = pool.length > 0 ? pool : active
  const idx = Math.floor(randomFn() * candidates.length)
  return candidates[idx]
}

export interface DiffChar {
  char: string
  isDiff: boolean
}

/**
 * 简单字符级比对，用于在拼写卡背面标红用户输入与正确答案的差异处。
 */
export function computeSpellingDiff(input: string, expected: string): DiffChar[] {
  const a = input.trim()
  const b = expected.trim()
  const normA = a.toLowerCase().replace(/’/g, "'")
  const normB = b.toLowerCase().replace(/’/g, "'")

  // Longest Common Subsequence DP on normalized strings
  const m = normA.length
  const n = normB.length
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  )
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (normA[i] === normB[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
  }

  const matched = new Array<boolean>(m).fill(false)
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (normA[i] === normB[j]) {
      matched[i] = true
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++
    } else {
      j++
    }
  }

  return Array.from(a).map((char, idx) => ({
    char,
    isDiff: !matched[idx]
  }))
}
