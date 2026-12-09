import {
  TOMBSTONE_TTL_MS,
  type Entry,
  type ExportBundle,
  type Occurrence,
  type SyncedSettings,
  type UsageRecord,
  type WordbookMeta
} from './types'

function isExpiredTombstone(
  deleted: boolean | undefined,
  deletedAt: number | undefined,
  now: number
): boolean {
  return Boolean(deleted && deletedAt !== undefined && now - deletedAt > TOMBSTONE_TTL_MS)
}

export function mergeWordbookMeta(a: WordbookMeta, b: WordbookMeta): WordbookMeta {
  const base = b.updatedAt > a.updatedAt ? { ...b } : { ...a }
  const maxUpdatedAt = Math.max(a.updatedAt, b.updatedAt)
  const delA = a.deleted ? (a.deletedAt ?? a.updatedAt) : -1
  const delB = b.deleted ? (b.deletedAt ?? b.updatedAt) : -1
  const maxDeletedAt = Math.max(delA, delB)

  if (maxDeletedAt > maxUpdatedAt) {
    return {
      ...base,
      deleted: true,
      deletedAt: maxDeletedAt
    }
  }
  const { deleted: _d, deletedAt: _da, ...clean } = base
  const lang = base.lang ?? a.lang ?? b.lang
  if (lang) clean.lang = lang
  return clean
}

export function mergeWordbooks(
  local: WordbookMeta[],
  remote: WordbookMeta[],
  now = Date.now()
): WordbookMeta[] {
  const map = new Map<string, WordbookMeta>()
  for (const wb of local) {
    map.set(wb.id, wb)
  }
  for (const wb of remote) {
    const existing = map.get(wb.id)
    map.set(wb.id, existing ? mergeWordbookMeta(existing, wb) : wb)
  }

  const result: WordbookMeta[] = []
  for (const wb of map.values()) {
    if (!isExpiredTombstone(wb.deleted, wb.deletedAt, now)) {
      result.push(wb)
    }
  }
  return result.sort((a, b) => a.createdAt - b.createdAt)
}

export function mergeOccurrence(a: Occurrence, b: Occurrence): Occurrence {
  const base = b.updatedAt > a.updatedAt ? { ...b } : { ...a }
  const maxUpdatedAt = Math.max(a.updatedAt, b.updatedAt)
  const delA = a.deleted ? (a.deletedAt ?? a.updatedAt) : -1
  const delB = b.deleted ? (b.deletedAt ?? b.updatedAt) : -1
  const maxDeletedAt = Math.max(delA, delB)

  if (maxDeletedAt >= maxUpdatedAt && maxDeletedAt >= 0) {
    return {
      ...base,
      deleted: true,
      deletedAt: maxDeletedAt
    }
  }
  const { deleted: _d, deletedAt: _da, ...clean } = base
  return clean
}

export function mergeOccurrences(
  local: Occurrence[],
  remote: Occurrence[],
  now = Date.now()
): Occurrence[] {
  const map = new Map<string, Occurrence>()
  for (const occ of local) {
    map.set(occ.id, occ)
  }
  for (const occ of remote) {
    const existing = map.get(occ.id)
    map.set(occ.id, existing ? mergeOccurrence(existing, occ) : occ)
  }

  const result: Occurrence[] = []
  for (const occ of map.values()) {
    if (!isExpiredTombstone(occ.deleted, occ.deletedAt, now)) {
      result.push(occ)
    }
  }
  return result.sort((a, b) => a.createdAt - b.createdAt)
}

export function mergeEntry(a: Entry, b: Entry, now = Date.now()): Entry {
  const metaWinner = b.metaUpdatedAt > a.metaUpdatedAt ? b : a
  const cardWinner = b.card.updatedAt > a.card.updatedAt ? b.card : a.card
  const occurrences = mergeOccurrences(a.occurrences, b.occurrences, now)

  const maxOccTimestamp = occurrences.reduce((acc, occ) => {
    const t = Math.max(occ.updatedAt, occ.deletedAt ?? 0, occ.createdAt)
    return Math.max(acc, t)
  }, 0)

  const maxFieldTimestamp = Math.max(
    a.createdAt,
    b.createdAt,
    metaWinner.metaUpdatedAt,
    cardWinner.updatedAt,
    maxOccTimestamp
  )

  const delA = a.deleted ? (a.deletedAt ?? 0) : -1
  const delB = b.deleted ? (b.deletedAt ?? 0) : -1
  const maxDeletedAt = Math.max(delA, delB)

  const lang = metaWinner.lang ?? a.lang ?? b.lang
  const merged: Entry = {
    id: a.id,
    wordbookId: metaWinner.wordbookId,
    ...(lang ? { lang } : {}),
    key: metaWinner.key,
    status: metaWinner.status,
    query: metaWinner.query,
    dict: metaWinner.dict,
    metaUpdatedAt: metaWinner.metaUpdatedAt,
    occurrences,
    card: cardWinner,
    createdAt: Math.min(a.createdAt, b.createdAt)
  }

  if (maxDeletedAt > maxFieldTimestamp) {
    merged.deleted = true
    merged.deletedAt = maxDeletedAt
  }

  return merged
}

/**
 * 合并同一单词本内的条目集合：仅按 id 合并，不同 id（即便 key 相同）永不自动合并。
 */
export function mergeEntries(
  local: Entry[],
  remote: Entry[],
  now = Date.now()
): Entry[] {
  const map = new Map<string, Entry>()
  for (const entry of local) {
    map.set(entry.id, entry)
  }
  for (const entry of remote) {
    const existing = map.get(entry.id)
    map.set(entry.id, existing ? mergeEntry(existing, entry, now) : entry)
  }

  const result: Entry[] = []
  for (const entry of map.values()) {
    if (!isExpiredTombstone(entry.deleted, entry.deletedAt, now)) {
      result.push(entry)
    }
  }
  return result.sort((a, b) => a.createdAt - b.createdAt)
}

export type SettingsExtensionMerger = (
  local: SyncedSettings,
  remote: SyncedSettings,
  baseMerged: SyncedSettings
) => SyncedSettings

const settingsMergers = new Set<SettingsExtensionMerger>()

/**
 * Register a custom settings merger executed after built-in field merging.
 */
export function registerSettingsMerger(merger: SettingsExtensionMerger): () => void {
  settingsMergers.add(merger)
  return () => {
    settingsMergers.delete(merger)
  }
}

const BUILTIN_SETTINGS_KEYS = new Set([
  'mwKey',
  'mwKeyUpdatedAt',
  'mwCollegiateKey',
  'mwCollegiateKeyUpdatedAt',
  'uiLang',
  'uiLangUpdatedAt',
  'appearance',
  'savedLabels',
  'fsrs',
  'lastWordbookId',
  'lastYueWordbookId',
  'reviewScopeIds',
  'prefsUpdatedAt'
])

function hasNumericUpdatedAt(
  val: unknown
): val is Record<string, unknown> & { updatedAt: number } {
  return (
    typeof val === 'object' &&
    val !== null &&
    !Array.isArray(val) &&
    typeof (val as { updatedAt?: unknown }).updatedAt === 'number'
  )
}

export function mergeSettings(
  local: SyncedSettings,
  remote: SyncedSettings
): SyncedSettings {
  const mwFromRemote = remote.mwKeyUpdatedAt > local.mwKeyUpdatedAt
  const localColUpdatedAt = local.mwCollegiateKeyUpdatedAt ?? 0
  const remoteColUpdatedAt = remote.mwCollegiateKeyUpdatedAt ?? 0
  const mwColFromRemote = remoteColUpdatedAt > localColUpdatedAt
  const localUiUpdatedAt = local.uiLangUpdatedAt ?? 0
  const remoteUiUpdatedAt = remote.uiLangUpdatedAt ?? 0
  const uiLangFromRemote = remoteUiUpdatedAt > localUiUpdatedAt
  const appFromRemote = remote.appearance.updatedAt > local.appearance.updatedAt
  const labelsFromRemote =
    remote.savedLabels.updatedAt > local.savedLabels.updatedAt
  const fsrsFromRemote = remote.fsrs.updatedAt > local.fsrs.updatedAt
  const prefsFromRemote = remote.prefsUpdatedAt > local.prefsUpdatedAt

  const resolvedUiLang = uiLangFromRemote ? remote.uiLang : local.uiLang
  const resolvedUiLangUpdatedAt = uiLangFromRemote ? remoteUiUpdatedAt : localUiUpdatedAt

  const baseMerged: SyncedSettings = {
    mwKey: mwFromRemote ? remote.mwKey : local.mwKey,
    mwKeyUpdatedAt: mwFromRemote ? remote.mwKeyUpdatedAt : local.mwKeyUpdatedAt,
    mwCollegiateKey: mwColFromRemote
      ? (remote.mwCollegiateKey ?? '')
      : (local.mwCollegiateKey ?? ''),
    mwCollegiateKeyUpdatedAt: mwColFromRemote
      ? remoteColUpdatedAt
      : localColUpdatedAt,
    ...(resolvedUiLang ? { uiLang: resolvedUiLang } : {}),
    uiLangUpdatedAt: resolvedUiLangUpdatedAt,
    appearance: appFromRemote ? { ...remote.appearance } : { ...local.appearance },
    savedLabels: labelsFromRemote
      ? { items: [...remote.savedLabels.items], updatedAt: remote.savedLabels.updatedAt }
      : { items: [...local.savedLabels.items], updatedAt: local.savedLabels.updatedAt },
    fsrs: fsrsFromRemote ? { ...remote.fsrs } : { ...local.fsrs },
    lastWordbookId: prefsFromRemote ? remote.lastWordbookId : local.lastWordbookId,
    lastYueWordbookId: prefsFromRemote
      ? remote.lastYueWordbookId
      : local.lastYueWordbookId,
    reviewScopeIds: prefsFromRemote
      ? remote.reviewScopeIds
        ? [...remote.reviewScopeIds]
        : undefined
      : local.reviewScopeIds
        ? [...local.reviewScopeIds]
        : undefined,
    prefsUpdatedAt: prefsFromRemote ? remote.prefsUpdatedAt : local.prefsUpdatedAt
  }

  // Preserve unknown / host extension fields with LWW rules
  const extraKeys = new Set<string>()
  for (const k of Object.keys(local)) {
    if (!BUILTIN_SETTINGS_KEYS.has(k)) extraKeys.add(k)
  }
  for (const k of Object.keys(remote)) {
    if (!BUILTIN_SETTINGS_KEYS.has(k)) extraKeys.add(k)
  }

  const handledKeys = new Set<string>()

  // Pass 1: handle <key> + <key>UpdatedAt pairs
  for (const k of extraKeys) {
    if (handledKeys.has(k) || k.endsWith('UpdatedAt')) continue
    const tsKey = `${k}UpdatedAt`
    const hasLocalTs = typeof local[tsKey] === 'number'
    const hasRemoteTs = typeof remote[tsKey] === 'number'
    if (!hasLocalTs && !hasRemoteTs) continue

    handledKeys.add(k)
    handledKeys.add(tsKey)

    const localTs = hasLocalTs ? (local[tsKey] as number) : -1
    const remoteTs = hasRemoteTs ? (remote[tsKey] as number) : -1
    const localDefined = local[k] !== undefined
    const remoteDefined = remote[k] !== undefined

    if (localDefined && !remoteDefined && remoteTs <= localTs) {
      baseMerged[k] = local[k]
    } else if (remoteDefined && !localDefined && localTs <= remoteTs) {
      baseMerged[k] = remote[k]
    } else {
      baseMerged[k] = remoteTs > localTs ? remote[k] : local[k]
    }
    baseMerged[tsKey] = Math.max(localTs, remoteTs)
  }

  // Pass 2: handle remaining standalone extra keys
  for (const k of extraKeys) {
    if (handledKeys.has(k)) continue
    const localVal = local[k]
    const remoteVal = remote[k]
    if (localVal !== undefined && remoteVal === undefined) {
      baseMerged[k] = localVal
    } else if (localVal === undefined && remoteVal !== undefined) {
      baseMerged[k] = remoteVal
    } else if (hasNumericUpdatedAt(localVal) && hasNumericUpdatedAt(remoteVal)) {
      baseMerged[k] =
        remoteVal.updatedAt > localVal.updatedAt ? remoteVal : localVal
    } else {
      baseMerged[k] = prefsFromRemote ? remoteVal : localVal
    }
  }

  let result: SyncedSettings = baseMerged
  for (const merger of settingsMergers) {
    result = merger(local, remote, result)
  }
  return result
}

export function formatDateYYYYMMDD(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * 按 每天 × 每设备 取较大值，仅保留最近 7 天。
 */
export function mergeUsage(
  local: UsageRecord[],
  remote: UsageRecord[],
  now = Date.now()
): UsageRecord[] {
  const map = new Map<
    string,
    { devices: Record<string, number>; collegiateDevices: Record<string, number> }
  >()

  const ingest = (records: UsageRecord[]) => {
    for (const rec of records) {
      let bucket = map.get(rec.date)
      if (!bucket) {
        bucket = { devices: {}, collegiateDevices: {} }
        map.set(rec.date, bucket)
      }
      for (const [deviceId, count] of Object.entries(rec.devices ?? {})) {
        bucket.devices[deviceId] = Math.max(bucket.devices[deviceId] ?? 0, count)
      }
      for (const [deviceId, count] of Object.entries(rec.collegiateDevices ?? {})) {
        bucket.collegiateDevices[deviceId] = Math.max(
          bucket.collegiateDevices[deviceId] ?? 0,
          count
        )
      }
    }
  }

  ingest(local)
  ingest(remote)

  const cutoffDate = new Date(now)
  cutoffDate.setDate(cutoffDate.getDate() - 6)
  const cutoffStr = formatDateYYYYMMDD(cutoffDate)

  const result: UsageRecord[] = []
  for (const [date, bucket] of map.entries()) {
    if (date >= cutoffStr) {
      const record: UsageRecord = { date, devices: bucket.devices }
      if (Object.keys(bucket.collegiateDevices).length > 0) {
        record.collegiateDevices = bucket.collegiateDevices
      }
      result.push(record)
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date))
}

export function mergeExportBundles(
  local: Omit<ExportBundle, 'version' | 'exportedAt'>,
  incoming: Omit<ExportBundle, 'version' | 'exportedAt'>,
  now = Date.now()
): Omit<ExportBundle, 'version' | 'exportedAt'> {
  let mergedExtensions: Record<string, Record<string, unknown>> | undefined
  if (local.extensions || incoming.extensions) {
    mergedExtensions = {}
    const extIds = new Set([
      ...Object.keys(local.extensions ?? {}),
      ...Object.keys(incoming.extensions ?? {})
    ])
    for (const id of extIds) {
      mergedExtensions[id] = {
        ...(local.extensions?.[id] ?? {}),
        ...(incoming.extensions?.[id] ?? {})
      }
    }
  }

  return {
    wordbooks: mergeWordbooks(local.wordbooks, incoming.wordbooks, now),
    entries: mergeEntries(local.entries, incoming.entries, now),
    settings: mergeSettings(local.settings, incoming.settings),
    usage: mergeUsage(local.usage, incoming.usage, now),
    ...(mergedExtensions ? { extensions: mergedExtensions } : {})
  }
}
