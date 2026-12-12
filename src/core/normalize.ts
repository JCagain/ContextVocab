import { createInitialCardState } from './review'
import {
  createDefaultSettings,
  type CardState,
  type DictData,
  type Entry,
  type EntryStatus,
  type Occurrence,
  type OccurrenceSource,
  type SyncedSettings,
  type WordbookMeta
} from './types'

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
}

export function normalizeTimestamp(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val
  }
  if (typeof val === 'string') {
    const trimmed = val.trim()
    if (trimmed) {
      if (/^\d+$/.test(trimmed)) {
        const num = Number(trimmed)
        if (Number.isFinite(num)) return num
      }
      const parsed = Date.parse(trimmed)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return fallback
}

export function normalizeFiniteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback
}

export function normalizeOccurrenceSource(raw: unknown): OccurrenceSource {
  if (isPlainRecord(raw) && raw.kind === 'external') {
    const { payload, ...other } = raw
    return {
      ...other,
      kind: 'external',
      app: typeof raw.app === 'string' ? raw.app : '',
      refId: typeof raw.refId === 'string' ? raw.refId : '',
      label: typeof raw.label === 'string' ? raw.label : '',
      ...(isPlainRecord(payload) ? { payload } : {})
    }
  }
  if (isPlainRecord(raw) && typeof raw.label === 'string' && raw.label.trim()) {
    return { kind: 'manual', label: raw.label }
  }
  return { kind: 'manual' }
}

export function normalizeOccurrences(raw: unknown, fallbackTs: number): Occurrence[] {
  if (!Array.isArray(raw)) return []
  const result: Occurrence[] = []
  for (const item of raw) {
    if (!isPlainRecord(item)) continue
    const createdAt = normalizeTimestamp(item.createdAt, fallbackTs)
    const updatedAt = normalizeTimestamp(item.updatedAt, createdAt)
    const ranges: [number, number][] = Array.isArray(item.ranges)
      ? item.ranges.filter(
          (r): r is [number, number] =>
            Array.isArray(r) &&
            r.length === 2 &&
            typeof r[0] === 'number' &&
            typeof r[1] === 'number'
        )
      : []
    const surface = Array.isArray(item.surface)
      ? item.surface.filter((s): s is string => typeof s === 'string')
      : []
    const spellingParts = Array.isArray(item.spellingParts)
      ? item.spellingParts.filter((s): s is string => typeof s === 'string')
      : [...surface]
    const { translation, senses, deleted, deletedAt, ...other } = item
    const occ: Occurrence = {
      ...other,
      id:
        typeof item.id === 'string' && item.id.trim()
          ? item.id.trim()
          : crypto.randomUUID(),
      context: typeof item.context === 'string' ? item.context : '',
      ranges,
      surface,
      spellingParts,
      source: normalizeOccurrenceSource(item.source),
      note: typeof item.note === 'string' ? item.note : '',
      createdAt,
      updatedAt
    }
    if (typeof translation === 'string') {
      occ.translation = translation
    }
    if (Array.isArray(senses)) {
      occ.senses = senses.filter(
        (s): s is NonNullable<Occurrence['senses']>[number] =>
          isPlainRecord(s) &&
          typeof s.entryId === 'string' &&
          typeof s.defIndex === 'number' &&
          typeof s.text === 'string'
      )
    }
    if (deleted === true) {
      occ.deleted = true
      occ.deletedAt = normalizeTimestamp(
        deletedAt,
        Math.max(fallbackTs, updatedAt)
      )
    }
    result.push(occ)
  }
  return result
}

export function normalizeCardState(raw: unknown, fallbackTs: number): CardState {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.fsrs)) {
    return createInitialCardState(fallbackTs)
  }
  const base = createInitialCardState(fallbackTs)
  const fsrs = raw.fsrs
  const serializedFsrs: CardState['fsrs'] = {
    ...fsrs,
    due: normalizeTimestamp(fsrs.due, base.fsrs.due),
    stability: normalizeFiniteNumber(fsrs.stability, base.fsrs.stability),
    difficulty: normalizeFiniteNumber(fsrs.difficulty, base.fsrs.difficulty),
    elapsed_days: normalizeFiniteNumber(fsrs.elapsed_days, base.fsrs.elapsed_days),
    scheduled_days: normalizeFiniteNumber(
      fsrs.scheduled_days,
      base.fsrs.scheduled_days
    ),
    reps: normalizeFiniteNumber(fsrs.reps, base.fsrs.reps),
    lapses: normalizeFiniteNumber(fsrs.lapses, base.fsrs.lapses),
    state: normalizeFiniteNumber(fsrs.state, base.fsrs.state)
  }
  if (fsrs.last_review !== undefined && fsrs.last_review !== null) {
    serializedFsrs.last_review = normalizeTimestamp(fsrs.last_review, fallbackTs)
  }
  return {
    ...raw,
    stage: raw.stage === 'spelling' ? 'spelling' : 'recognition',
    streak: normalizeFiniteNumber(raw.streak, 0),
    fsrs: serializedFsrs,
    updatedAt: normalizeTimestamp(raw.updatedAt, fallbackTs)
  }
}

export function normalizeWordbookMeta(
  item: Record<string, unknown>,
  now: number
): WordbookMeta {
  const id = typeof item.id === 'string' ? item.id.trim() : ''
  const rawName = typeof item.name === 'string' ? item.name.trim() : ''
  const createdAt = normalizeTimestamp(item.createdAt, now)
  const updatedAt = normalizeTimestamp(item.updatedAt, createdAt)
  const { lang, deleted, deletedAt, description, ...other } = item
  const wb: WordbookMeta = {
    ...other,
    id,
    name: rawName || id,
    kind: item.kind === 'external' ? 'external' : 'manual',
    createdAt,
    updatedAt
  }
  if (typeof description === 'string') {
    wb.description = description
  }
  if (lang === 'yue' || lang === 'en') {
    wb.lang = lang
  }
  if (deleted === true) {
    wb.deleted = true
    wb.deletedAt = normalizeTimestamp(deletedAt, Math.max(now, updatedAt))
  }
  return wb
}

function normalizeDictionary(raw: unknown, key: string, createdAt: number): DictData | undefined {
  if (!isPlainRecord(raw)) return undefined
  const source = raw.source === 'wordshk' || raw.source === 'mw-learners' || raw.source === 'mw-collegiate'
    ? raw.source : 'manual'
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  const items = Array.isArray(raw.items) ? raw.items : []
  return {
    ...raw,
    source,
    headword: str(raw.headword, key),
    fetchedAt: normalizeTimestamp(raw.fetchedAt, createdAt),
    items: items.flatMap((item, i) => {
      if (!isPlainRecord(item)) return []
      return [{
        ...item,
        hw: str(item.hw, key),
        fl: str(item.fl, ''),
        entryId: str(item.entryId, `${key}:${i}`),
        defs: strings(item.defs),
        ipa: typeof item.ipa === 'string' ? item.ipa : undefined,
        audioUrl: typeof item.audioUrl === 'string' ? item.audioUrl : undefined,
        posTags: item.posTags === undefined ? undefined : strings(item.posTags),
        labelTags: item.labelTags === undefined ? undefined : strings(item.labelTags),
        examples: Array.isArray(item.examples)
          ? item.examples.map((ex) => isPlainRecord(ex)
            ? { ...ex, yue: str(ex.yue, ''), eng: str(ex.eng, '') } : null)
          : undefined
      }]
    })
  }
}

export function normalizeEntry(
  item: Record<string, unknown>,
  opts: { wordbookId: string; now: number }
): Entry | null {
  const id = typeof item.id === 'string' ? item.id.trim() : ''
  if (!id) return null
  const rawKey = typeof item.key === 'string' ? item.key.trim() : ''
  const rawQuery = typeof item.query === 'string' ? item.query.trim() : ''
  const key = rawKey || rawQuery || id
  const wordbookId =
    typeof item.wordbookId === 'string' && item.wordbookId.trim()
      ? item.wordbookId.trim()
      : opts.wordbookId
  const createdAt = normalizeTimestamp(item.createdAt, opts.now)
  const metaUpdatedAt = normalizeTimestamp(item.metaUpdatedAt, createdAt)
  const dict = normalizeDictionary(item.dict, key, createdAt)
  const status: EntryStatus =
    item.status === 'ok' || item.status === 'pending' || item.status === 'notfound'
      ? item.status
      : dict
        ? 'ok'
        : 'pending'
  const { lang, dict: _dict, deleted, deletedAt, ...other } = item
  const entry: Entry = {
    ...other,
    id,
    wordbookId,
    ...(lang === 'yue' || lang === 'en' ? { lang } : {}),
    key,
    status,
    query: typeof item.query === 'string' && item.query.trim() ? item.query : key,
    ...(dict ? { dict } : {}),
    metaUpdatedAt,
    occurrences: normalizeOccurrences(item.occurrences, createdAt),
    card: normalizeCardState(item.card, createdAt),
    createdAt
  }
  if (deleted === true) {
    entry.deleted = true
    entry.deletedAt = normalizeTimestamp(
      deletedAt,
      Math.max(opts.now, metaUpdatedAt)
    )
  }
  return entry
}

// Local IDs are IndexedDB keys and may also be referenced by host apps.
export function normalizeLocalEntry(entry: Entry): Entry {
  const normalized = normalizeEntry({ ...entry }, { wordbookId: entry.wordbookId, now: 0 })
  return normalized ? { ...normalized, id: entry.id, wordbookId: entry.wordbookId } : entry
}

function str(val: unknown, fallback: string): string {
  return typeof val === 'string' ? val : fallback
}

export function normalizeSettings(raw: unknown): SyncedSettings {
  const defaults = createDefaultSettings(0)
  const src = isPlainRecord(raw) ? raw : {}
  const result: SyncedSettings = { ...defaults, ...src } as SyncedSettings

  result.mwKey = str(src.mwKey, '')
  result.mwKeyUpdatedAt = normalizeFiniteNumber(src.mwKeyUpdatedAt, 0)
  result.mwCollegiateKey = str(src.mwCollegiateKey, '')
  result.mwCollegiateKeyUpdatedAt = normalizeFiniteNumber(
    src.mwCollegiateKeyUpdatedAt,
    0
  )
  if (src.uiLang === 'zh' || src.uiLang === 'en') {
    result.uiLang = src.uiLang
  } else {
    delete result.uiLang
  }
  result.uiLangUpdatedAt = normalizeFiniteNumber(src.uiLangUpdatedAt, 0)

  const app = isPlainRecord(src.appearance) ? src.appearance : {}
  const appearance: SyncedSettings['appearance'] = {
    fontSize: normalizeFiniteNumber(app.fontSize, defaults.appearance.fontSize),
    updatedAt: normalizeFiniteNumber(app.updatedAt, 0)
  }
  if (typeof app.maxWidth === 'number' && Number.isFinite(app.maxWidth)) {
    appearance.maxWidth = app.maxWidth
  } else if (defaults.appearance.maxWidth !== undefined) {
    appearance.maxWidth = defaults.appearance.maxWidth
  }
  if (typeof app.lineHeight === 'number' && Number.isFinite(app.lineHeight)) {
    appearance.lineHeight = app.lineHeight
  }
  result.appearance = appearance

  const labels = isPlainRecord(src.savedLabels) ? src.savedLabels : {}
  result.savedLabels = {
    items: Array.isArray(labels.items)
      ? labels.items.filter((s): s is string => typeof s === 'string')
      : [],
    updatedAt: normalizeFiniteNumber(labels.updatedAt, 0)
  }

  const fsrs = isPlainRecord(src.fsrs) ? src.fsrs : {}
  result.fsrs = {
    requestRetention: normalizeFiniteNumber(
      fsrs.requestRetention,
      defaults.fsrs.requestRetention
    ),
    maximumInterval: normalizeFiniteNumber(
      fsrs.maximumInterval,
      defaults.fsrs.maximumInterval
    ),
    updatedAt: normalizeFiniteNumber(fsrs.updatedAt, 0)
  }

  result.lastWordbookId =
    typeof src.lastWordbookId === 'string' ? src.lastWordbookId : undefined
  result.lastYueWordbookId =
    typeof src.lastYueWordbookId === 'string' ? src.lastYueWordbookId : undefined
  result.reviewScopeIds = Array.isArray(src.reviewScopeIds)
    ? src.reviewScopeIds.filter((s): s is string => typeof s === 'string')
    : src.reviewScopeIds === null ? null : undefined
  result.prefsUpdatedAt = normalizeFiniteNumber(src.prefsUpdatedAt, 0)
  return result
}
