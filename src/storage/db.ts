import {
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction
} from 'idb'
import type {
  DeviceLocal,
  Entry,
  ExportBundle,
  SyncedSettings,
  UsageRecord,
  WordbookMeta
} from '../core/types'

export interface DictCacheRecord {
  query: string
  fetchedAt: number
  raw: unknown
}

export interface OutboxRecord {
  id?: number
  path: string
  createdAt: number
}

export interface ContextVocabDB extends DBSchema {
  wordbooks: {
    key: string
    value: WordbookMeta
  }
  entries: {
    key: string
    value: Entry
    indexes: {
      wordbookId: string
      wordbookId_key: [string, string]
      status: string
      due: number
    }
  }
  settings: {
    key: 'synced'
    value: SyncedSettings
  }
  local: {
    key: 'device'
    value: DeviceLocal
  }
  dictCache: {
    key: string
    value: DictCacheRecord
  }
  usage: {
    key: string
    value: UsageRecord
  }
  outbox: {
    key: number
    value: OutboxRecord
  }
}

export interface ExtraStoreSpec {
  name: string
  options?: IDBObjectStoreParameters
  indexes?: {
    name: string
    keyPath: string | string[]
    options?: IDBIndexParameters
  }[]
}

export interface StorageExtension {
  id: string
  version?: number
  stores?: ExtraStoreSpec[]
  upgrade?: (
    db: IDBPDatabase<any>,
    oldVersion: number,
    newVersion: number | null,
    tx: IDBPTransaction<any, string[], 'versionchange'>
  ) => void
  onExport?: (db: IDBPDatabase<any>) => Promise<Record<string, unknown>>
  onImport?: (
    extData: Record<string, unknown> | undefined,
    bundle: ExportBundle,
    db: IDBPDatabase<any>
  ) => Promise<{ outboxPaths?: string[] } | void>
  onClear?: (db: IDBPDatabase<any>) => Promise<void>
}

export const DB_NAME = 'context-vocab'
export const DB_VERSION = 1

export class StorageUnavailableError extends Error {
  readonly code: 'unavailable' | 'quota'
  constructor(code: 'unavailable' | 'quota', message: string) {
    super(message)
    this.name = 'StorageUnavailableError'
    this.code = code
  }
}

let currentDbName = DB_NAME
const storageExtensions = new Map<string, StorageExtension>()
let dbPromise: Promise<IDBPDatabase<ContextVocabDB>> | null = null
let storageFatalListener: ((err: StorageUnavailableError) => void) | null = null

export function configureDatabase(options: { name?: string }): void {
  const nextName = options.name?.trim()
  if (nextName && nextName !== currentDbName) {
    currentDbName = nextName
    dbPromise = null
  }
}

export function getDatabaseName(): string {
  return currentDbName
}

export function registerStorageExtension(ext: StorageExtension): () => void {
  storageExtensions.set(ext.id, ext)
  return () => {
    storageExtensions.delete(ext.id)
  }
}

export function getRegisteredStorageExtensions(): StorageExtension[] {
  return Array.from(storageExtensions.values())
}

export async function resetDBForTests(options?: {
  clearExtensions?: boolean
  resetName?: boolean
}): Promise<void> {
  const pending = dbPromise
  dbPromise = null
  if (pending) {
    try {
      const db = await pending
      db.close()
    } catch {
      // Ignore failures closing broken test connections
    }
  }
  if (options?.clearExtensions) {
    storageExtensions.clear()
  }
  if (options?.resetName) {
    currentDbName = DB_NAME
  }
}

export function setStorageFatalListener(
  fn: ((err: StorageUnavailableError) => void) | null
): void {
  storageFatalListener = fn
}

export function classifyStorageError(err: unknown): StorageUnavailableError | null {
  if (err instanceof StorageUnavailableError) return err
  if (err && typeof err === 'object') {
    const name = (err as { name?: string }).name ?? ''
    if (name === 'QuotaExceededError') {
      return new StorageUnavailableError(
        'quota',
        '浏览器本地存储空间不足，无法继续写入。请先导出备份并清理浏览器空间后重试。'
      )
    }
    if (
      name === 'SecurityError' ||
      name === 'InvalidStateError' ||
      name === 'UnknownError'
    ) {
      return new StorageUnavailableError(
        'unavailable',
        '浏览器 IndexedDB 存储不可用（可能处于隐私模式或被禁用），无法保存数据。请更换正常浏览模式后重试。'
      )
    }
  }
  return null
}

export function notifyIfStorageFatal(err: unknown): void {
  const classified = classifyStorageError(err)
  if (classified && storageFatalListener) {
    storageFatalListener(classified)
  }
}

async function openDatabaseWithFallback(): Promise<IDBPDatabase<ContextVocabDB>> {
  const exts = getRegisteredStorageExtensions()
  const targetVersion =
    exts.length === 0
      ? DB_VERSION
      : Math.max(DB_VERSION, ...exts.map((e) => e.version ?? 2))

  try {
    return await openDB<ContextVocabDB>(currentDbName, targetVersion, {
      upgrade(db, oldVersion, newVersion, transaction) {
        if (!db.objectStoreNames.contains('wordbooks')) {
          db.createObjectStore('wordbooks', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('entries')) {
          const entryStore = db.createObjectStore('entries', { keyPath: 'id' })
          entryStore.createIndex('wordbookId', 'wordbookId', { unique: false })
          entryStore.createIndex('wordbookId_key', ['wordbookId', 'key'], {
            unique: false
          })
          entryStore.createIndex('status', 'status', { unique: false })
          entryStore.createIndex('due', 'card.fsrs.due', { unique: false })
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings')
        }
        if (!db.objectStoreNames.contains('local')) {
          db.createObjectStore('local')
        }
        if (!db.objectStoreNames.contains('dictCache')) {
          db.createObjectStore('dictCache', { keyPath: 'query' })
        }
        if (!db.objectStoreNames.contains('usage')) {
          db.createObjectStore('usage', { keyPath: 'date' })
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', {
            keyPath: 'id',
            autoIncrement: true
          })
        }

        const rawDb = db as unknown as IDBPDatabase<any>
        const rawTx = transaction as unknown as IDBPTransaction<
          any,
          string[],
          'versionchange'
        >

        for (const ext of exts) {
          for (const spec of ext.stores ?? []) {
            const store = rawDb.objectStoreNames.contains(spec.name)
              ? rawTx.objectStore(spec.name)
              : rawDb.createObjectStore(spec.name, spec.options)
            for (const idx of spec.indexes ?? []) {
              if (!store.indexNames.contains(idx.name)) {
                store.createIndex(idx.name, idx.keyPath, idx.options)
              }
            }
          }
          ext.upgrade?.(rawDb, oldVersion, newVersion, rawTx)
        }
      }
    })
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      (err as { name?: string }).name === 'VersionError'
    ) {
      // Fallback: open higher-version same-origin DB without requesting a downgrade version
      return openDB<ContextVocabDB>(currentDbName)
    }
    throw err
  }
}

export async function getDB(): Promise<IDBPDatabase<ContextVocabDB>> {
  if (typeof indexedDB === 'undefined') {
    const err = new StorageUnavailableError(
      'unavailable',
      '当前浏览器不支持 IndexedDB，无法使用本地存储。'
    )
    storageFatalListener?.(err)
    throw err
  }
  if (!dbPromise) {
    dbPromise = openDatabaseWithFallback().catch((err) => {
      dbPromise = null
      const classified =
        classifyStorageError(err) ??
        new StorageUnavailableError(
          'unavailable',
          '无法打开浏览器 IndexedDB 本地数据库，请检查浏览器权限设置。'
        )
      storageFatalListener?.(classified)
      throw classified
    })
  }
  return dbPromise
}

export async function verifyStorageReady(): Promise<void> {
  const db = await getDB()
  // Quick read test to ensure the DB is genuinely usable
  await db.count('wordbooks')
}
