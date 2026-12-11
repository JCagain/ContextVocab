import type { IDBPDatabase, IDBPObjectStore } from 'idb'
import {
  createDefaultSettings,
  CURRENT_SYNC_SCHEMA_VERSION,
  DAILY_MW_HARD_LIMIT,
  getEntryLang,
  getWordbookLang,
  type DeviceLocal,
  type Entry,
  type ExportBundle,
  type MwDictSource,
  type Occurrence,
  type SyncedSettings,
  type TargetLang,
  type UsageRecord,
  type WordbookMeta
} from '../core/types'
import {
  selectOccurrencesByBook,
  type BatchUpdateOccurrencesResult,
  type BookOccurrenceRecord,
  type OccurrencePatch,
  type OccurrenceUpdateItem,
  type QueryBookOccurrencesOptions
} from '../core/occurrences'
import { formatDateYYYYMMDD, mergeExportBundles } from '../core/merge'
import {
  normalizeLocalEntry,
  normalizeSettings,
  normalizeWordbookMeta
} from '../core/normalize'
import {
  getDB,
  getRegisteredStorageExtensions,
  notifyIfStorageFatal,
  type ContextVocabDB,
  type DictCacheRecord
} from './db'

export {
  selectOccurrencesByBook,
  type BatchUpdateOccurrencesResult,
  type BookOccurrenceRecord,
  type OccurrencePatch,
  type OccurrenceUpdateItem,
  type QueryBookOccurrencesOptions
}

type MutationListener = (paths: string[]) => void
const mutationListeners = new Set<MutationListener>()

type EntryStateSyncListener = (entries: Entry[]) => void
const entryStateSyncListeners = new Set<EntryStateSyncListener>()

export function registerEntryStateSync(
  listener: EntryStateSyncListener
): () => void {
  entryStateSyncListeners.add(listener)
  return () => entryStateSyncListeners.delete(listener)
}

async function notifyEntryStateSync(): Promise<void> {
  if (entryStateSyncListeners.size === 0) return
  const entries = await getAllEntries(false)
  for (const fn of entryStateSyncListeners) {
    fn(entries)
  }
}

export function onLocalMutation(listener: MutationListener): () => void {
  mutationListeners.add(listener)
  return () => mutationListeners.delete(listener)
}

function emitMutation(paths: string[]): void {
  for (const fn of mutationListeners) {
    fn(paths)
  }
}

export function wordbookFilePath(wordbookId: string): string {
  return `wordbooks/${wordbookId}.json`
}

export const PATH_WORDBOOK_INDEX = 'wordbooks/index.json'
export const PATH_SETTINGS = 'settings.json'
export const PATH_USAGE = 'usage.json'

type WritableOutbox = Pick<
  IDBPObjectStore<ContextVocabDB, ['outbox'], 'outbox', 'readwrite'>,
  'getAll' | 'delete' | 'add'
>

async function replaceOutboxRecords(store: WritableOutbox, paths: ReadonlySet<string>): Promise<void> {
  const existing = await store.getAll()
  const now = Date.now()
  for (const record of existing) {
    if (record.id !== undefined && paths.has(record.path)) {
      await store.delete(record.id)
    }
  }
  for (const path of paths) {
    await store.add({ path, createdAt: now })
  }
}

export async function enqueueOutbox(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const changedPaths = new Set(paths)
  try {
    const db = await getDB()
    const tx = db.transaction('outbox', 'readwrite')
    await Promise.all([tx.done, replaceOutboxRecords(tx.store, changedPaths)])
    emitMutation([...changedPaths])
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

export async function getOutboxPaths(): Promise<{ id: number; path: string }[]> {
  const db = await getDB()
  const items = await db.getAll('outbox')
  return items
    .filter((i): i is { id: number; path: string; createdAt: number } => i.id !== undefined)
    .map((i) => ({ id: i.id, path: i.path }))
}

export async function clearOutboxIds(ids: number[]): Promise<void> {
  if (ids.length === 0) return
  const db = await getDB()
  const tx = db.transaction('outbox', 'readwrite')
  for (const id of ids) {
    await tx.store.delete(id)
  }
  await tx.done
}

// --- DeviceLocal ---

function createDeviceLocal(): DeviceLocal {
  return {
    deviceId: crypto.randomUUID(),
    github: { owner: '', repo: '', token: '', branch: 'main' },
    syncedShas: {},
    lastPullAt: 0,
    lastPushAt: 0,
    syncSchemaVersion: CURRENT_SYNC_SCHEMA_VERSION
  }
}

async function promoteAutoWordbook(wordbookId: string): Promise<boolean> {
  const local = await getDeviceLocal()
  if (!local.autoWordbookIds?.includes(wordbookId)) {
    return false
  }
  await updateDeviceLocal((current) => {
    current.autoWordbookIds = (current.autoWordbookIds ?? []).filter(
      (id) => id !== wordbookId
    )
  })
  return true
}

export async function getDeviceLocal(): Promise<DeviceLocal> {
  const db = await getDB()
  return (await db.get('local', 'device')) ?? updateDeviceLocal()
}

export async function updateDeviceLocal(update?: (local: DeviceLocal) => void): Promise<DeviceLocal> {
  try {
    const db = await getDB()
    const tx = db.transaction('local', 'readwrite')
    const local = (await tx.store.get('device')) ?? createDeviceLocal()
    update?.(local)
    await Promise.all([tx.done, tx.store.put(local, 'device')])
    return local
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

// --- Settings ---

export async function getSyncedSettings(): Promise<SyncedSettings> {
  const db = await getDB()
  const existing = await db.get('settings', 'synced')
  if (existing) {
    return normalizeSettings(existing)
  }
  const defaults = createDefaultSettings(0)
  try {
    await db.put('settings', defaults, 'synced')
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
  return defaults
}

export async function saveSyncedSettings(
  settings: SyncedSettings,
  syncOutbox = true
): Promise<void> {
  try {
    const db = await getDB()
    await db.put('settings', settings, 'synced')
    if (syncOutbox) {
      await enqueueOutbox([PATH_SETTINGS])
    }
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

// --- Wordbooks ---

// IndexedDB preserves object fields, but their insertion order has no meaning.
function sameStoredData(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameStoredData(value, right[index]))
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  const a = left as Record<string, unknown>
  const b = right as Record<string, unknown>
  return Object.keys(a).every((key) => sameStoredData(a[key], b[key])) &&
    Object.keys(b).every((key) => key in a || b[key] === undefined)
}

/**
 * 规整本机 IndexedDB 中由旧版本写入的不完整单词本/词条记录（缺 card、occurrences 等），
 * 防止界面渲染时因字段缺失崩溃。不入 outbox。
 */
export async function repairLocalData(): Promise<{
  wordbooks: number
  entries: number
}> {
  const db = await getDB()
  let wbFixed = 0
  let entryFixed = 0
  try {
    const wbTx = db.transaction('wordbooks', 'readwrite')
    const wbs = (await wbTx.store.getAll()) as unknown[]
    for (const rec of wbs) {
      if (!rec || typeof rec !== 'object') continue
      const raw = rec as Record<string, unknown>
      if (typeof raw.id !== 'string' || !raw.id.trim()) continue
      const normalized = { ...normalizeWordbookMeta(raw, 0), id: raw.id }
      if (!sameStoredData(rec, normalized)) {
        await wbTx.store.put(normalized)
        wbFixed++
      }
    }
    await wbTx.done

    const entryTx = db.transaction('entries', 'readwrite')
    const entries = await entryTx.store.getAll()
    for (const rec of entries) {
      const normalized = normalizeLocalEntry(rec)
      if (!sameStoredData(rec, normalized)) {
        await entryTx.store.put(normalized)
        entryFixed++
      }
    }
    await entryTx.done
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
  return { wordbooks: wbFixed, entries: entryFixed }
}

export async function getAllWordbooks(includeDeleted = false): Promise<WordbookMeta[]> {
  const db = await getDB()
  const all = await db.getAll('wordbooks')
  const list = includeDeleted ? all : all.filter((w) => !w.deleted)
  return list.sort((a, b) => a.createdAt - b.createdAt)
}

export async function getWordbook(id: string): Promise<WordbookMeta | undefined> {
  const db = await getDB()
  return db.get('wordbooks', id)
}

export async function saveWordbook(
  wb: WordbookMeta,
  syncOutbox = true
): Promise<void> {
  try {
    const db = await getDB()
    await db.put('wordbooks', wb)
    if (syncOutbox) {
      await enqueueOutbox([PATH_WORDBOOK_INDEX])
    }
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

export async function createWordbook(
  name: string,
  description?: string,
  lang: TargetLang = 'en'
): Promise<WordbookMeta> {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new Error('单词本名称不能为空。')
  }
  const existing = await getAllWordbooks(false)
  if (existing.some((w) => w.name.trim().toLowerCase() === trimmed.toLowerCase())) {
    throw new Error(`已存在名为「${trimmed}」的单词本，请换一个名称。`)
  }
  const now = Date.now()
  const wb: WordbookMeta = {
    id: crypto.randomUUID(),
    name: trimmed,
    description: description?.trim() || undefined,
    kind: 'manual',
    lang,
    createdAt: now,
    updatedAt: now
  }
  await saveWordbook(wb, true)
  return wb
}

export async function updateWordbook(
  id: string,
  name: string,
  description?: string
): Promise<WordbookMeta> {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new Error('单词本名称不能为空。')
  }
  const existing = await getAllWordbooks(false)
  if (
    existing.some(
      (w) => w.id !== id && w.name.trim().toLowerCase() === trimmed.toLowerCase()
    )
  ) {
    throw new Error(`已存在名为「${trimmed}」的单词本，请换一个名称。`)
  }
  const current = await getWordbook(id)
  if (!current) {
    throw new Error('找不到该单词本。')
  }
  const updated: WordbookMeta = {
    ...current,
    name: trimmed,
    description: description?.trim() || undefined,
    updatedAt: Date.now()
  }
  await promoteAutoWordbook(id)
  await saveWordbook(updated, true)
  return updated
}

export async function deleteWordbook(id: string): Promise<void> {
  const current = await getWordbook(id)
  if (!current) return
  const local = await getDeviceLocal()
  const isAuto = Boolean(local.autoWordbookIds?.includes(id))
  try {
    const db = await getDB()
    const entries = await db.getAllFromIndex('entries', 'wordbookId', id)
    if (isAuto) {
      if (entries.length === 0) {
        const tx = db.transaction('wordbooks', 'readwrite')
        await tx.store.delete(id)
        await tx.done
        await updateDeviceLocal((curr) => {
          curr.autoWordbookIds = (curr.autoWordbookIds ?? []).filter(
            (x) => x !== id
          )
        })
        return
      }
      await updateDeviceLocal((curr) => {
        curr.autoWordbookIds = (curr.autoWordbookIds ?? []).filter(
          (x) => x !== id
        )
      })
    }
    const now = Math.max(Date.now(), current.updatedAt + 1)
    const tombstoned: WordbookMeta = {
      ...current,
      deleted: true,
      deletedAt: now
    }
    const tx = db.transaction(['wordbooks', 'entries'], 'readwrite')
    await tx.objectStore('wordbooks').put(tombstoned)
    for (const entry of entries) {
      if (!entry.deleted) {
        const entryDelAt = Math.max(
          now,
          entry.metaUpdatedAt + 1,
          entry.card.updatedAt + 1
        )
        await tx.objectStore('entries').put({
          ...entry,
          deleted: true,
          deletedAt: entryDelAt
        })
      }
    }
    await tx.done
    await enqueueOutbox([PATH_WORDBOOK_INDEX, wordbookFilePath(id)])
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

export async function ensureDefaultWordbook(
  lang: TargetLang = 'en',
  defaultName?: string
): Promise<WordbookMeta> {
  const active = await getAllWordbooks(false)
  const matching = active.filter((w) => getWordbookLang(w) === lang)
  if (matching.length > 0) return matching[0]

  const baseName =
    defaultName?.trim() || (lang === 'yue' ? '粤语单词本' : '默认单词本')
  const nameTaken = active.some(
    (w) => w.name.trim().toLowerCase() === baseName.toLowerCase()
  )
  const finalName = nameTaken
    ? `${baseName} (${lang === 'yue' ? '粵' : 'EN'})`
    : baseName
  const now = Date.now()
  const wb: WordbookMeta = {
    id: crypto.randomUUID(),
    name: finalName,
    kind: 'manual',
    lang,
    createdAt: now,
    updatedAt: now
  }
  await saveWordbook(wb, false)
  await updateDeviceLocal((local) => {
    const ids = local.autoWordbookIds ?? []
    if (!ids.includes(wb.id)) {
      local.autoWordbookIds = [...ids, wb.id]
    }
  })
  return wb
}

// --- Entries ---

export async function getAllEntries(includeDeleted = false): Promise<Entry[]> {
  const db = await getDB()
  const all = await db.getAll('entries')
  return includeDeleted ? all : all.filter((e) => !e.deleted)
}

export async function getEntriesByWordbook(
  wordbookId: string,
  includeDeleted = false
): Promise<Entry[]> {
  const db = await getDB()
  const all = await db.getAllFromIndex('entries', 'wordbookId', wordbookId)
  return includeDeleted ? all : all.filter((e) => !e.deleted)
}

export async function getEntriesByWordbookAndKey(
  wordbookId: string,
  key: string
): Promise<Entry[]> {
  const db = await getDB()
  const all = await db.getAllFromIndex('entries', 'wordbookId_key', [
    wordbookId,
    key
  ])
  return all.filter((e) => !e.deleted)
}

export async function getEntry(id: string): Promise<Entry | undefined> {
  const db = await getDB()
  return db.get('entries', id)
}

export async function getOccurrencesByBook(
  bookId: string,
  options?: Omit<QueryBookOccurrencesOptions, 'activeWordbookIds'>
): Promise<BookOccurrenceRecord[]> {
  if (!bookId) return []
  const includeDeleted = options?.includeDeleted ?? false
  const [entries, activeWbs] = await Promise.all([
    getAllEntries(includeDeleted),
    includeDeleted ? Promise.resolve(undefined) : getAllWordbooks(false)
  ])
  const activeWordbookIds = activeWbs
    ? new Set(activeWbs.map((w) => w.id))
    : undefined
  return selectOccurrencesByBook(entries, bookId, {
    ...options,
    activeWordbookIds
  })
}

function applyOccurrencePatch(
  occ: Occurrence,
  patch: OccurrencePatch,
  now: number
): Occurrence {
  const nextUpdatedAt = Math.max(now, occ.updatedAt + 1)
  const next: Occurrence = {
    ...occ,
    ...patch,
    id: occ.id,
    updatedAt: nextUpdatedAt
  }
  if (patch.deleted === true && patch.deletedAt === undefined) {
    next.deletedAt = nextUpdatedAt
  }
  return next
}

export async function updateOccurrencesByBook(
  bookId: string,
  updater: (
    occurrence: Occurrence,
    entry: Entry
  ) => OccurrencePatch | null | undefined,
  options?: { app?: string; syncOutbox?: boolean }
): Promise<BatchUpdateOccurrencesResult> {
  if (!bookId) {
    return { updatedOccurrenceCount: 0, updatedEntryIds: [] }
  }
  const activeWbs = await getAllWordbooks(false)
  const activeWbIds = new Set(activeWbs.map((w) => w.id))
  const appFilter = options?.app

  let updatedOccurrenceCount = 0
  const updatedEntryIds: string[] = []
  const affectedWordbookIds = new Set<string>()

  try {
    const db = await getDB()
    const tx = db.transaction('entries', 'readwrite')
    const allEntries = await tx.store.getAll()
    const now = Date.now()

    for (const entry of allEntries) {
      if (entry.deleted || !activeWbIds.has(entry.wordbookId)) continue
      let entryChanged = false
      const nextOccurrences = entry.occurrences.map((occ) => {
        if (occ.deleted) return occ
        if (occ.source.kind !== 'external' || occ.source.refId !== bookId) {
          return occ
        }
        if (appFilter !== undefined && occ.source.app !== appFilter) {
          return occ
        }
        const patch = updater(occ, entry)
        if (!patch) return occ

        entryChanged = true
        updatedOccurrenceCount++
        return applyOccurrencePatch(occ, patch, now)
      })

      if (entryChanged) {
        await tx.store.put({ ...entry, occurrences: nextOccurrences })
        updatedEntryIds.push(entry.id)
        affectedWordbookIds.add(entry.wordbookId)
      }
    }

    await tx.done
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }

  if (updatedEntryIds.length > 0) {
    if (options?.syncOutbox !== false) {
      await enqueueOutbox(
        Array.from(affectedWordbookIds).map((id) => wordbookFilePath(id))
      )
    }
    await notifyEntryStateSync()
  }

  return { updatedOccurrenceCount, updatedEntryIds }
}

export async function batchUpdateOccurrences(
  updates: OccurrenceUpdateItem[],
  options?: { syncOutbox?: boolean }
): Promise<BatchUpdateOccurrencesResult> {
  if (updates.length === 0) {
    return { updatedOccurrenceCount: 0, updatedEntryIds: [] }
  }

  const patchByOccId = new Map<string, OccurrencePatch>()
  const hintedEntryIds = new Set<string>()
  let allHaveEntryId = true

  for (const item of updates) {
    const prev = patchByOccId.get(item.occurrenceId)
    patchByOccId.set(
      item.occurrenceId,
      prev ? { ...prev, ...item.patch } : item.patch
    )
    if (item.entryId) {
      hintedEntryIds.add(item.entryId)
    } else {
      allHaveEntryId = false
    }
  }

  let updatedOccurrenceCount = 0
  const updatedEntryIds: string[] = []
  const affectedWordbookIds = new Set<string>()

  try {
    const db = await getDB()
    const tx = db.transaction('entries', 'readwrite')

    let candidateEntries: Entry[] = []
    if (allHaveEntryId && hintedEntryIds.size > 0) {
      const hintedResults = await Promise.all(
        Array.from(hintedEntryIds).map((id) => tx.store.get(id))
      )
      const foundMap = new Map<string, Entry>()
      for (const e of hintedResults) {
        if (e) foundMap.set(e.id, e)
      }
      const matchedOccIds = new Set<string>()
      for (const e of foundMap.values()) {
        for (const occ of e.occurrences) {
          if (patchByOccId.has(occ.id)) matchedOccIds.add(occ.id)
        }
      }
      if (matchedOccIds.size === patchByOccId.size) {
        candidateEntries = Array.from(foundMap.values())
      } else {
        candidateEntries = await tx.store.getAll()
      }
    } else {
      candidateEntries = await tx.store.getAll()
    }

    const now = Date.now()
    for (const entry of candidateEntries) {
      if (entry.deleted) continue
      let entryChanged = false
      const nextOccurrences = entry.occurrences.map((occ) => {
        const patch = patchByOccId.get(occ.id)
        if (!patch || occ.deleted) return occ
        entryChanged = true
        updatedOccurrenceCount++
        return applyOccurrencePatch(occ, patch, now)
      })
      if (entryChanged) {
        await tx.store.put({ ...entry, occurrences: nextOccurrences })
        updatedEntryIds.push(entry.id)
        affectedWordbookIds.add(entry.wordbookId)
      }
    }

    await tx.done
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }

  if (updatedEntryIds.length > 0) {
    if (options?.syncOutbox !== false) {
      await enqueueOutbox(
        Array.from(affectedWordbookIds).map((id) => wordbookFilePath(id))
      )
    }
    await notifyEntryStateSync()
  }

  return { updatedOccurrenceCount, updatedEntryIds }
}

export async function saveEntry(
  entry: Entry,
  syncOutbox = true
): Promise<void> {
  try {
    const db = await getDB()
    if (!entry.deleted) {
      const wb = await db.get('wordbooks', entry.wordbookId)
      if (wb && getWordbookLang(wb) !== getEntryLang(entry)) {
        throw new Error('Cannot save an entry into a wordbook of a different language.')
      }
    }
    await db.put('entries', entry)
    const promoted = !entry.deleted
      ? await promoteAutoWordbook(entry.wordbookId)
      : false
    if (syncOutbox) {
      const paths = promoted
        ? [PATH_WORDBOOK_INDEX, wordbookFilePath(entry.wordbookId)]
        : [wordbookFilePath(entry.wordbookId)]
      await enqueueOutbox(paths)
    }
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

export async function deleteEntry(entryId: string): Promise<void> {
  const entry = await getEntry(entryId)
  if (!entry) return
  const maxOccTs = entry.occurrences.reduce(
    (m, o) => Math.max(m, o.updatedAt, o.deletedAt ?? 0, o.createdAt),
    0
  )
  const deletedAt = Math.max(
    Date.now(),
    entry.metaUpdatedAt + 1,
    entry.card.updatedAt + 1,
    maxOccTs + 1
  )
  await saveEntry({ ...entry, deleted: true, deletedAt }, true)
}

/**
 * 同单词本内合并两个条目：出处合并，复习状态保留 due 更早者，词典信息保留目标条目的。
 */
export async function mergeEntriesInSameWordbook(
  sourceEntryId: string,
  targetEntryId: string
): Promise<Entry> {
  const source = await getEntry(sourceEntryId)
  const target = await getEntry(targetEntryId)
  if (!source || !target) {
    throw new Error('找不到要合并的词条。')
  }
  const now = Date.now()

  const mergedOccurrences: Occurrence[] = [...target.occurrences]
  const targetOccIds = new Set(mergedOccurrences.map((o) => o.id))
  for (const occ of source.occurrences) {
    if (!occ.deleted && !targetOccIds.has(occ.id)) {
      mergedOccurrences.push({ ...occ, updatedAt: now })
    }
  }

  const earlierCard =
    source.card.fsrs.due < target.card.fsrs.due
      ? { ...source.card, updatedAt: now }
      : { ...target.card, updatedAt: now }

  const updatedTarget: Entry = {
    ...target,
    occurrences: mergedOccurrences,
    card: earlierCard
  }

  const maxSourceTs = source.occurrences.reduce(
    (m, o) => Math.max(m, o.updatedAt, o.deletedAt ?? 0, o.createdAt),
    0
  )
  const deletedSource: Entry = {
    ...source,
    deleted: true,
    deletedAt: Math.max(
      now,
      source.metaUpdatedAt + 1,
      source.card.updatedAt + 1,
      maxSourceTs + 1
    )
  }

  try {
    const db = await getDB()
    const tx = db.transaction('entries', 'readwrite')
    await tx.store.put(updatedTarget)
    await tx.store.put(deletedSource)
    await tx.done
    await enqueueOutbox([wordbookFilePath(target.wordbookId)])
    return updatedTarget
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

/**
 * 跨单词本移动条目：原单词本对原 entry.id 写删除墓碑，目标单词本写入新 id 条目（或并入目标已有条目），两份文件同一次 commit 提交。
 */
export async function moveEntryToWordbook(
  sourceEntryId: string,
  targetWordbookId: string,
  mergeTargetEntryId?: string
): Promise<Entry> {
  const source = await getEntry(sourceEntryId)
  if (!source) {
    throw new Error('找不到要移动的词条。')
  }
  if (source.wordbookId === targetWordbookId) {
    return source
  }

  const targetWb = await getWordbook(targetWordbookId)
  if (!targetWb) {
    throw new Error('找不到目标单词本。')
  }
  if (getWordbookLang(targetWb) !== getEntryLang(source)) {
    throw new Error('Cannot move an entry into a wordbook of a different language.')
  }

  const now = Date.now()
  const maxSourceTs = source.occurrences.reduce(
    (m, o) => Math.max(m, o.updatedAt, o.deletedAt ?? 0, o.createdAt),
    0
  )
  const deletedSource: Entry = {
    ...source,
    deleted: true,
    deletedAt: Math.max(
      now,
      source.metaUpdatedAt + 1,
      source.card.updatedAt + 1,
      maxSourceTs + 1
    )
  }

  let resultEntry: Entry
  if (mergeTargetEntryId) {
    const target = await getEntry(mergeTargetEntryId)
    if (!target) {
      throw new Error('找不到目标词条。')
    }
    const mergedOccs: Occurrence[] = [...target.occurrences]
    const existingIds = new Set(mergedOccs.map((o) => o.id))
    for (const occ of source.occurrences) {
      if (!occ.deleted) {
        const newId = existingIds.has(occ.id) ? crypto.randomUUID() : occ.id
        mergedOccs.push({ ...occ, id: newId, updatedAt: now })
      }
    }
    const earlierCard =
      source.card.fsrs.due < target.card.fsrs.due
        ? { ...source.card, updatedAt: now }
        : { ...target.card, updatedAt: now }

    resultEntry = {
      ...target,
      occurrences: mergedOccs,
      card: earlierCard
    }
  } else {
    resultEntry = {
      ...source,
      id: crypto.randomUUID(),
      wordbookId: targetWordbookId,
      metaUpdatedAt: now,
      card: { ...source.card, updatedAt: now },
      occurrences: source.occurrences
        .filter((o) => !o.deleted)
        .map((o) => ({ ...o, updatedAt: now })),
      deleted: undefined,
      deletedAt: undefined
    }
  }

  try {
    const db = await getDB()
    const tx = db.transaction('entries', 'readwrite')
    await tx.store.put(deletedSource)
    await tx.store.put(resultEntry)
    await tx.done
    const promoted = await promoteAutoWordbook(targetWordbookId)
    const outboxPaths = promoted
      ? [
          PATH_WORDBOOK_INDEX,
          wordbookFilePath(source.wordbookId),
          wordbookFilePath(targetWordbookId)
        ]
      : [
          wordbookFilePath(source.wordbookId),
          wordbookFilePath(targetWordbookId)
        ]
    await enqueueOutbox(outboxPaths)
    return resultEntry
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

// --- DictCache ---

function buildDictCacheKey(query: string, source: MwDictSource): string {
  const clean = query.trim().toLowerCase()
  return source === 'mw-collegiate' ? `mw-collegiate:${clean}` : clean
}

export async function getDictCache(
  query: string,
  source: MwDictSource = 'mw-learners'
): Promise<DictCacheRecord | undefined> {
  const db = await getDB()
  return db.get('dictCache', buildDictCacheKey(query, source))
}

export async function putDictCache(
  query: string,
  raw: unknown,
  source: MwDictSource = 'mw-learners'
): Promise<void> {
  try {
    const db = await getDB()
    await db.put('dictCache', {
      query: buildDictCacheKey(query, source),
      fetchedAt: Date.now(),
      raw
    })
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

// --- Usage ---

export async function getAllUsage(): Promise<UsageRecord[]> {
  const db = await getDB()
  return db.getAll('usage')
}

function sumDeviceMap(devices?: Record<string, number>): number {
  return Object.values(devices ?? {}).reduce((sum, n) => sum + n, 0)
}

export async function getTodayUsageTotals(
  now = new Date()
): Promise<{ learners: number; collegiate: number }> {
  const db = await getDB()
  const today = formatDateYYYYMMDD(now)
  const record = await db.get('usage', today)
  return {
    learners: sumDeviceMap(record?.devices),
    collegiate: sumDeviceMap(record?.collegiateDevices)
  }
}

export async function getTodayUsageTotal(
  now = new Date(),
  source: MwDictSource = 'mw-learners'
): Promise<number> {
  const totals = await getTodayUsageTotals(now)
  return source === 'mw-collegiate' ? totals.collegiate : totals.learners
}

export async function incrementTodayUsage(
  source: MwDictSource = 'mw-learners',
  now = new Date()
): Promise<
  { kind: 'counted' | 'local_limit'; todayTotal: number } | { kind: 'server_limit' }
> {
  const today = formatDateYYYYMMDD(now)
  const isCollegiate = source === 'mw-collegiate'
  try {
    const db = await getDB()
    const tx = db.transaction(['local', 'usage', 'outbox'], 'readwrite')
    const localStore = tx.objectStore('local')
    let local = await localStore.get('device')
    if (!local) {
      local = createDeviceLocal()
      await localStore.put(local, 'device')
    }
    const blockedDate = isCollegiate
      ? local.mwCollegiateQuotaBlockedDate
      : local.mwQuotaBlockedDate
    if (blockedDate === today) {
      await tx.done
      return { kind: 'server_limit' }
    }
    const usage = tx.objectStore('usage')
    const existing = (await usage.get(today)) ?? {
      date: today,
      devices: {}
    }
    const bucket = isCollegiate ? (existing.collegiateDevices ?? {}) : existing.devices
    const todayTotal = sumDeviceMap(bucket)
    if (todayTotal >= DAILY_MW_HARD_LIMIT) {
      await tx.done
      return { kind: 'local_limit', todayTotal }
    }
    const nextCount = (bucket[local.deviceId] ?? 0) + 1
    const updated: UsageRecord = isCollegiate
      ? {
          ...existing,
          date: today,
          devices: existing.devices ?? {},
          collegiateDevices: {
            ...bucket,
            [local.deviceId]: nextCount
          }
        }
      : {
          ...existing,
          date: today,
          devices: {
            ...bucket,
            [local.deviceId]: nextCount
          }
        }
    await Promise.all([
      tx.done,
      usage.put(updated),
      replaceOutboxRecords(tx.objectStore('outbox'), new Set([PATH_USAGE]))
    ])
    emitMutation([PATH_USAGE])
    return { kind: 'counted', todayTotal: todayTotal + 1 }
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

// --- Export / Import / Clear ---

export async function exportAllDataBundle(): Promise<ExportBundle> {
  const [wordbooks, entries, settings, usage] = await Promise.all([
    getAllWordbooks(true),
    getAllEntries(true),
    getSyncedSettings(),
    getAllUsage()
  ])
  const exts = getRegisteredStorageExtensions()
  let extensionsData: Record<string, Record<string, unknown>> | undefined
  if (exts.some((e) => e.onExport)) {
    const db = await getDB()
    const rawDb = db as unknown as IDBPDatabase<any>
    extensionsData = {}
    for (const ext of exts) {
      if (ext.onExport) {
        extensionsData[ext.id] = await ext.onExport(rawDb)
      }
    }
  }
  return {
    version: 1,
    exportedAt: Date.now(),
    wordbooks,
    entries,
    settings,
    usage,
    ...(extensionsData && Object.keys(extensionsData).length > 0
      ? { extensions: extensionsData }
      : {})
  }
}

export async function importDataBundle(bundle: ExportBundle): Promise<void> {
  if (
    !bundle ||
    !Array.isArray(bundle.wordbooks) ||
    !Array.isArray(bundle.entries) ||
    !bundle.settings
  ) {
    throw new Error('导入文件格式不正确，请选择本工具导出的 JSON 备份文件。')
  }

  const [localWbs, localEntries, localSettings, localUsage, deviceLocal] =
    await Promise.all([
      getAllWordbooks(true),
      getAllEntries(true),
      getSyncedSettings(),
      getAllUsage(),
      getDeviceLocal()
    ])

  const autoSet = new Set(deviceLocal.autoWordbookIds ?? [])
  const entryWbIds = new Set(localEntries.map((e) => e.wordbookId))
  const discardedAutoIds = new Set<string>()
  const filteredLocalWbs =
    bundle.wordbooks.length > 0 && autoSet.size > 0
      ? localWbs.filter((wb) => {
          if (autoSet.has(wb.id) && !wb.deleted && !entryWbIds.has(wb.id)) {
            discardedAutoIds.add(wb.id)
            return false
          }
          return true
        })
      : localWbs
  const importedWbIds = new Set(bundle.wordbooks.map((wb) => wb.id))

  const merged = mergeExportBundles(
    {
      wordbooks: filteredLocalWbs,
      entries: localEntries,
      settings: localSettings,
      usage: localUsage
    },
    {
      wordbooks: bundle.wordbooks,
      entries: bundle.entries,
      settings: bundle.settings,
      usage: Array.isArray(bundle.usage) ? bundle.usage : []
    }
  )

  try {
    const db = await getDB()
    const tx = db.transaction(
      ['wordbooks', 'entries', 'settings', 'usage'],
      'readwrite'
    )
    await tx.objectStore('wordbooks').clear()
    for (const wb of merged.wordbooks) {
      await tx.objectStore('wordbooks').put(wb)
    }
    await tx.objectStore('entries').clear()
    for (const entry of merged.entries) {
      await tx.objectStore('entries').put(entry)
    }
    await tx.objectStore('settings').put(merged.settings, 'synced')
    await tx.objectStore('usage').clear()
    for (const u of merged.usage) {
      await tx.objectStore('usage').put(u)
    }
    await tx.done

    const affectedPaths = new Set<string>([
      PATH_WORDBOOK_INDEX,
      PATH_SETTINGS,
      PATH_USAGE
    ])
    for (const wb of merged.wordbooks) {
      affectedPaths.add(wordbookFilePath(wb.id))
    }

    const exts = getRegisteredStorageExtensions()
    if (exts.length > 0) {
      const rawDb = db as unknown as IDBPDatabase<any>
      for (const ext of exts) {
        if (ext.onImport) {
          const res = await ext.onImport(
            bundle.extensions?.[ext.id],
            bundle,
            rawDb
          )
          if (res?.outboxPaths) {
            for (const p of res.outboxPaths) {
              if (p) affectedPaths.add(p)
            }
          }
        }
      }
    }

    await enqueueOutbox(Array.from(affectedPaths))
    if (discardedAutoIds.size > 0 || importedWbIds.size > 0) {
      await updateDeviceLocal((curr) => {
        if (curr.autoWordbookIds?.length) {
          curr.autoWordbookIds = curr.autoWordbookIds.filter(
            (id) => !discardedAutoIds.has(id) && !importedWbIds.has(id)
          )
        }
      })
    }
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}

export async function clearAllLocalData(): Promise<void> {
  try {
    const db = await getDB()
    const tx = db.transaction(
      ['wordbooks', 'entries', 'settings', 'local', 'dictCache', 'usage', 'outbox'],
      'readwrite'
    )
    await Promise.all([
      tx.objectStore('wordbooks').clear(),
      tx.objectStore('entries').clear(),
      tx.objectStore('settings').clear(),
      tx.objectStore('local').clear(),
      tx.objectStore('dictCache').clear(),
      tx.objectStore('usage').clear(),
      tx.objectStore('outbox').clear()
    ])
    await tx.done

    const exts = getRegisteredStorageExtensions()
    if (exts.length > 0) {
      const rawDb = db as unknown as IDBPDatabase<any>
      for (const ext of exts) {
        if (ext.onClear) {
          await ext.onClear(rawDb)
        } else if (ext.stores && ext.stores.length > 0) {
          const existingStores = ext.stores
            .map((s) => s.name)
            .filter((name) => rawDb.objectStoreNames.contains(name))
          if (existingStores.length > 0) {
            const extTx = rawDb.transaction(existingStores, 'readwrite')
            await Promise.all([
              extTx.done,
              ...existingStores.map((name) => extTx.objectStore(name).clear())
            ])
          }
        }
      }
    }
  } catch (err) {
    notifyIfStorageFatal(err)
    throw err
  }
}
