import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  DeviceLocal,
  Entry,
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
      'wordbookId_key': [string, string]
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

let dbPromise: Promise<IDBPDatabase<ContextVocabDB>> | null = null
let storageFatalListener: ((err: StorageUnavailableError) => void) | null = null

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
    dbPromise = openDB<ContextVocabDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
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
      }
    }).catch((err) => {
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
