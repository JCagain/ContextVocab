export type WordbookKind = 'manual' | 'external'
export type TargetLang = 'en' | 'yue'
export type UiLang = 'zh' | 'en'

export interface WordbookMeta {
  id: string
  name: string
  description?: string
  kind: WordbookKind
  lang?: TargetLang
  createdAt: number
  updatedAt: number
  deleted?: boolean
  deletedAt?: number
}

export type EntryStatus = 'ok' | 'pending' | 'notfound'

export interface DictExample {
  yue: string
  eng: string
}

export interface DictItem {
  entryId: string
  hw: string
  fl: string
  posTags?: string[]
  labelTags?: string[]
  unreviewed?: boolean
  ipa?: string
  audioUrl?: string
  defs: string[]
  examples?: (DictExample | null)[]
}

export type MwDictSource = 'mw-learners' | 'mw-collegiate'
export type DictSource = MwDictSource | 'wordshk' | 'manual'

export interface DictData {
  source: DictSource
  fetchedAt: number
  headword: string
  items: DictItem[]
}

export interface OccurrenceSense {
  entryId: string
  defIndex: number
  text: string
}

export type OccurrenceSource =
  | { kind: 'manual'; label?: string }
  | {
      kind: 'external'
      app: string
      refId: string
      label: string
      payload?: Record<string, unknown>
    }

export interface Occurrence {
  id: string
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts: string[]
  translation?: string
  source: OccurrenceSource
  senses?: OccurrenceSense[]
  note: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
  deletedAt?: number
}

export type ReviewStage = 'recognition' | 'spelling'

export interface SerializedFsrsCard {
  due: number
  stability: number
  difficulty: number
  elapsed_days: number
  scheduled_days: number
  reps: number
  lapses: number
  state: number
  last_review?: number
}

export interface CardState {
  stage: ReviewStage
  streak: number
  fsrs: SerializedFsrsCard
  updatedAt: number
}

export interface Entry {
  id: string
  wordbookId: string
  lang?: TargetLang
  key: string
  status: EntryStatus
  query: string
  dict?: DictData
  metaUpdatedAt: number
  occurrences: Occurrence[]
  card: CardState
  createdAt: number
  deleted?: boolean
  deletedAt?: number
}

export interface SyncedSettings {
  mwKey: string
  mwKeyUpdatedAt: number
  mwCollegiateKey?: string
  mwCollegiateKeyUpdatedAt?: number
  uiLang?: UiLang
  uiLangUpdatedAt?: number
  appearance: {
    fontSize: number
    maxWidth?: number
    lineHeight?: number
    updatedAt: number
  }
  savedLabels: {
    items: string[]
    updatedAt: number
  }
  fsrs: {
    requestRetention: number
    maximumInterval: number
    updatedAt: number
  }
  lastWordbookId?: string
  lastYueWordbookId?: string
  // Legacy empty arrays and missing values mean all books; null is an explicit empty selection.
  reviewScopeIds?: string[] | null
  prefsUpdatedAt: number
  bookPrefs?: Record<string, unknown>
  lineHeight?: number
  [key: string]: unknown
}

export interface DeviceLocal {
  deviceId: string
  github: {
    owner: string
    repo: string
    token: string
    branch: string
  }
  syncedShas: Record<string, string>
  lastPullAt: number
  lastPushAt: number
  mwQuotaBlockedDate?: string
  mwCollegiateQuotaBlockedDate?: string
  autoWordbookIds?: string[]
  syncedWordbookIds?: string[]
  syncSchemaVersion?: number
}

// Re-read files that v2 could mark as applied before their book was indexed.
export const CURRENT_SYNC_SCHEMA_VERSION = 3

export interface UsageRecord {
  date: string
  devices: Record<string, number>
  collegiateDevices?: Record<string, number>
}

export interface WordbookIndexFile {
  wordbooks: WordbookMeta[]
}

export interface WordbookDataFile {
  wordbookId: string
  entries: Entry[]
}

export interface UsageFile {
  days: UsageRecord[]
}

export interface ExportBundle {
  version: number
  exportedAt: number
  wordbooks: WordbookMeta[]
  entries: Entry[]
  settings: SyncedSettings
  usage: UsageRecord[]
  extensions?: Record<string, Record<string, unknown>>
}

export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy'

export type SyncStateKind =
  | 'unconfigured'
  | 'synced'
  | 'syncing'
  | 'pending'
  | 'offline'
  | 'error'

export interface SyncStatusInfo {
  kind: SyncStateKind
  pendingCount: number
  lastSyncAt: number
  errorMessage?: string
}

export const DEFAULT_FONT_SIZE = 18
export const MIN_FONT_SIZE = 8
export const MAX_FONT_SIZE = 24
export const DEFAULT_MAX_WIDTH = 800
export const MIN_MAX_WIDTH = 600
export const MAX_MAX_WIDTH = 1280
export const DEFAULT_LINE_HEIGHT = 1.7
export const MIN_LINE_HEIGHT = 1.0
export const MAX_LINE_HEIGHT = 2.0
export const DEFAULT_REQUEST_RETENTION = 0.9
export const MIN_REQUEST_RETENTION = 0.75
export const MAX_REQUEST_RETENTION = 0.97
export const DEFAULT_MAXIMUM_INTERVAL = 36500
export const MAX_CONTEXT_LENGTH = 2000
export const MAX_SELECTED_TOKENS = 20
export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000
export const DAILY_MW_WARN_LIMIT = 900
export const DAILY_MW_HARD_LIMIT = 1000

export function getWordbookLang(wb?: Pick<WordbookMeta, 'lang'> | null): TargetLang {
  return wb?.lang === 'yue' ? 'yue' : 'en'
}

export function getEntryLang(entry?: Pick<Entry, 'lang'> | null): TargetLang {
  return entry?.lang === 'yue' ? 'yue' : 'en'
}

export function getEntryAudioUrl(
  entry?:
    | (Pick<Entry, 'lang' | 'dict'> & {
        occurrences?: Pick<Occurrence, 'deleted' | 'senses'>[]
      })
    | null
): string | undefined {
  if (!entry || getEntryLang(entry) === 'yue') return undefined
  const items = entry.dict?.items
  if (!items || items.length === 0) return undefined
  if (entry.occurrences) {
    const selectedEntryIds = new Set<string>()
    for (const occ of entry.occurrences) {
      if (occ.deleted || !occ.senses) continue
      for (const s of occ.senses) {
        selectedEntryIds.add(s.entryId)
      }
    }
    if (selectedEntryIds.size > 0) {
      const matchedAudio = items.find(
        (item) => selectedEntryIds.has(item.entryId) && Boolean(item.audioUrl)
      )?.audioUrl
      if (matchedAudio) return matchedAudio
    }
  }
  return items.find((item) => Boolean(item.audioUrl))?.audioUrl
}

export function createDefaultSettings(now = 0): SyncedSettings {
  return {
    mwKey: '',
    mwKeyUpdatedAt: now,
    mwCollegiateKey: '',
    mwCollegiateKeyUpdatedAt: now,
    uiLangUpdatedAt: now,
    appearance: {
      fontSize: DEFAULT_FONT_SIZE,
      maxWidth: DEFAULT_MAX_WIDTH,
      updatedAt: now
    },
    savedLabels: {
      items: [],
      updatedAt: now
    },
    fsrs: {
      requestRetention: DEFAULT_REQUEST_RETENTION,
      maximumInterval: DEFAULT_MAXIMUM_INTERVAL,
      updatedAt: now
    },
    lastWordbookId: undefined,
    lastYueWordbookId: undefined,
    reviewScopeIds: [],
    prefsUpdatedAt: now
  }
}
