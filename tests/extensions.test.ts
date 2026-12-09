import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// --- In-memory IndexedDB ('idb') mock for Node Vitest ---
interface FakeIndexMeta {
  name: string
  keyPath: string | string[]
}

interface FakeStoreState {
  keyPath: string | string[] | null
  autoIncrement: boolean
  nextKey: number
  indexes: Map<string, FakeIndexMeta>
  records: Map<string, unknown>
}

interface FakeDbState {
  version: number
  stores: Map<string, FakeStoreState>
}

const fakeDbRegistry = new Map<string, FakeDbState>()
const txLog: { dbName: string; stores: string[]; mode: string }[] = []

function encodeKey(key: unknown): string {
  return JSON.stringify(key)
}

function getByPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') {
      return undefined
    }
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

function extractIndexKey(record: unknown, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath)) {
    return keyPath.map((p) => getByPath(record, p))
  }
  return getByPath(record, keyPath)
}

function cloneVal<T>(val: T): T {
  return val === undefined ? val : structuredClone(val)
}

function makeFakeStringList(names: Iterable<string>) {
  const list = Array.from(names)
  return {
    length: list.length,
    contains: (name: string) => list.includes(name),
    item: (idx: number) => list[idx] ?? null,
    [Symbol.iterator]: () => list[Symbol.iterator]()
  }
}

function createFakeStoreHandle(store: FakeStoreState, isUpgrade = false) {
  const resolveRecordKey = (value: unknown, explicitKey?: unknown): unknown => {
    if (explicitKey !== undefined) return explicitKey
    if (typeof store.keyPath === 'string') {
      const existing = (value as Record<string, unknown>)[store.keyPath]
      if (existing !== undefined) return existing
      if (store.autoIncrement) {
        const nextId = store.nextKey++
        ;(value as Record<string, unknown>)[store.keyPath] = nextId
        return nextId
      }
    }
    if (store.autoIncrement) {
      return store.nextKey++
    }
    throw new Error('Missing key for out-of-line store')
  }

  return {
    get indexNames() {
      return makeFakeStringList(store.indexes.keys())
    },
    createIndex: (
      name: string,
      keyPath: string | string[],
      _options?: IDBIndexParameters
    ) => {
      if (!isUpgrade) {
        throw new Error('createIndex only allowed in versionchange')
      }
      store.indexes.set(name, { name, keyPath })
      return {}
    },
    index: (name: string) => {
      const idx = store.indexes.get(name)
      if (!idx) {
        throw new Error(`Index not found: ${name}`)
      }
      return {
        getAll: async (query?: unknown) => {
          const all = Array.from(store.records.values()).map((r) => cloneVal(r))
          if (query === undefined || query === null) return all
          const target = encodeKey(query)
          return all.filter(
            (r) => encodeKey(extractIndexKey(r, idx.keyPath)) === target
          )
        }
      }
    },
    get: async (key: unknown) => cloneVal(store.records.get(encodeKey(key))),
    getAll: async () =>
      Array.from(store.records.values()).map((r) => cloneVal(r)),
    count: async () => store.records.size,
    put: async (value: unknown, explicitKey?: unknown) => {
      const cloned = cloneVal(value)
      const key = resolveRecordKey(cloned, explicitKey)
      store.records.set(encodeKey(key), cloned)
      return key
    },
    add: async (value: unknown, explicitKey?: unknown) => {
      const cloned = cloneVal(value)
      const key = resolveRecordKey(cloned, explicitKey)
      store.records.set(encodeKey(key), cloned)
      return key
    },
    delete: async (key: unknown) => {
      store.records.delete(encodeKey(key))
    },
    clear: async () => {
      store.records.clear()
    }
  }
}

function createFakeDbHandle(dbName: string, state: FakeDbState) {
  let closed = false
  return {
    get name() {
      return dbName
    },
    get version() {
      return state.version
    },
    get objectStoreNames() {
      return makeFakeStringList(state.stores.keys())
    },
    close: () => {
      closed = true
    },
    createObjectStore: (
      name: string,
      options?: IDBObjectStoreParameters
    ) => {
      const store: FakeStoreState = {
        keyPath: options?.keyPath ?? null,
        autoIncrement: Boolean(options?.autoIncrement),
        nextKey: 1,
        indexes: new Map(),
        records: new Map()
      }
      state.stores.set(name, store)
      return createFakeStoreHandle(store, true)
    },
    transaction: (
      storeNames: string | string[],
      mode: IDBTransactionMode = 'readonly'
    ) => {
      if (closed) {
        throw new Error('Database connection is closing')
      }
      const list = Array.isArray(storeNames) ? storeNames : [storeNames]
      txLog.push({ dbName, stores: list, mode })
      const getStore = (name: string) => {
        const s = state.stores.get(name)
        if (!s) throw new Error(`Object store not found: ${name}`)
        return createFakeStoreHandle(s, mode === 'versionchange')
      }
      return {
        store: list.length === 1 ? getStore(list[0]) : undefined,
        objectStore: (name: string) => getStore(name),
        done: Promise.resolve()
      }
    },
    get: async (storeName: string, key: unknown) => {
      const s = state.stores.get(storeName)
      if (!s) throw new Error(`Object store not found: ${storeName}`)
      return cloneVal(s.records.get(encodeKey(key)))
    },
    put: async (storeName: string, value: unknown, key?: unknown) => {
      const s = state.stores.get(storeName)
      if (!s) throw new Error(`Object store not found: ${storeName}`)
      return createFakeStoreHandle(s).put(value, key)
    },
    getAll: async (storeName: string) => {
      const s = state.stores.get(storeName)
      if (!s) throw new Error(`Object store not found: ${storeName}`)
      return Array.from(s.records.values()).map((r) => cloneVal(r))
    },
    getAllFromIndex: async (
      storeName: string,
      indexName: string,
      query?: unknown
    ) => {
      const s = state.stores.get(storeName)
      if (!s) throw new Error(`Object store not found: ${storeName}`)
      return createFakeStoreHandle(s).index(indexName).getAll(query)
    },
    count: async (storeName: string) => {
      const s = state.stores.get(storeName)
      if (!s) throw new Error(`Object store not found: ${storeName}`)
      return s.records.size
    }
  }
}

vi.mock('idb', () => ({
  openDB: vi.fn(
    async (
      name: string,
      version?: number,
      callbacks?: {
        upgrade?: (
          db: unknown,
          oldVersion: number,
          newVersion: number | null,
          tx: unknown
        ) => void
      }
    ) => {
      let state = fakeDbRegistry.get(name)
      if (!state) {
        state = { version: 0, stores: new Map() }
        fakeDbRegistry.set(name, state)
      }

      if (version !== undefined && state.version > version) {
        const err = new Error(
          `The requested version (${version}) is less than the existing version (${state.version}).`
        )
        err.name = 'VersionError'
        throw err
      }

      const dbHandle = createFakeDbHandle(name, state)
      if (version !== undefined && state.version < version) {
        const oldVersion = state.version
        state.version = version
        const txHandle = {
          objectStore: (storeName: string) => {
            const s = state!.stores.get(storeName)
            if (!s) throw new Error(`Object store not found: ${storeName}`)
            return createFakeStoreHandle(s, true)
          },
          done: Promise.resolve()
        }
        callbacks?.upgrade?.(dbHandle, oldVersion, version, txHandle)
      }
      return dbHandle
    }
  )
}))

import {
  mergeExportBundles,
  mergeSettings,
  registerSettingsMerger
} from '../src/core/merge'
import { selectOccurrencesByBook } from '../src/core/occurrences'
import { createInitialCardState } from '../src/core/review'
import {
  createDefaultSettings,
  DEFAULT_LINE_HEIGHT,
  type Entry,
  type ExportBundle,
  type Occurrence,
  type SyncedSettings,
  type WordbookMeta
} from '../src/core/types'
import { lookupWordshk, setWordshkDictBaseUrl } from '../src/dict/wordshk'
import { setRuntimeLocaleOverride, setUiLang, uiLangSignal } from '../src/i18n'
import {
  configureDatabase,
  getDatabaseName,
  getDB,
  registerStorageExtension,
  resetDBForTests
} from '../src/storage/db'
import {
  batchUpdateOccurrences,
  clearAllLocalData,
  exportAllDataBundle,
  getAllEntries,
  getDeviceLocal,
  getOccurrencesByBook,
  getOutboxPaths,
  importDataBundle,
  saveEntry,
  saveWordbook,
  updateDeviceLocal,
  updateOccurrencesByBook,
  wordbookFilePath
} from '../src/storage/repo'
import {
  prettyJson,
  registerSyncFileExtension,
  syncEngine
} from '../src/sync/engine'
import {
  closeLookupModal,
  lookupModalHostSignal,
  openLookupModal
} from '../src/ui/components/LookupModalHost'
import { resolveLookupModalDefaults } from '../src/ui/components/LookupModal'
import { configureVocabUI } from '../src/ui/config'
import { navigate, setCustomNavigate } from '../src/ui/router'
import {
  entriesSignal,
  onAppStateRefresh,
  refreshAppState,
  settingsSignal
} from '../src/ui/state'

function makeExternalOcc(
  id: string,
  bookId: string,
  updatedAt = 1000,
  overrides: Partial<Occurrence> = {}
): Occurrence {
  return {
    id,
    context: 'He picked up the lantern.',
    ranges: [
      [3, 9],
      [10, 12]
    ],
    surface: ['picked', 'up'],
    spellingParts: ['picked up'],
    translation: '他捡起了灯笼。',
    source: {
      kind: 'external',
      app: 'multialign',
      refId: bookId,
      label: 'Book One',
      payload: {
        bookId,
        segmentId: 'seg-1',
        versionId: 'v-en',
        sentIndex: 0
      }
    },
    note: '',
    createdAt: 1000,
    updatedAt,
    ...overrides
  }
}

function makeEntry(
  id: string,
  wordbookId: string,
  key: string,
  occurrences: Occurrence[],
  overrides: Partial<Entry> = {}
): Entry {
  return {
    id,
    wordbookId,
    key,
    status: 'ok',
    query: key,
    metaUpdatedAt: 1000,
    occurrences,
    card: createInitialCardState(1000),
    createdAt: 1000,
    ...overrides
  }
}

function makeWordbook(
  id: string,
  name: string,
  overrides: Partial<WordbookMeta> = {}
): WordbookMeta {
  return {
    id,
    name,
    kind: 'manual',
    lang: 'en',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

describe('v2.1.0 extensions & host contracts', () => {
  beforeEach(async () => {
    fakeDbRegistry.clear()
    txLog.length = 0
    vi.stubGlobal('indexedDB', {})
    vi.stubGlobal('navigator', { onLine: true, language: 'zh-CN' })
    await resetDBForTests({ clearExtensions: true, resetName: true })
    entriesSignal.value = []
    settingsSignal.value = createDefaultSettings()
    configureVocabUI({})
    setCustomNavigate(null)
    setWordshkDictBaseUrl(null)
    setRuntimeLocaleOverride(null)
    closeLookupModal()
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await resetDBForTests({ clearExtensions: true, resetName: true })
  })

  // 1. mergeSettings unknown fields + registerSettingsMerger
  describe('mergeSettings & registerSettingsMerger', () => {
    it('preserves appearance.lineHeight and unknown top-level fields using LWW rules', () => {
      const local = createDefaultSettings(100)
      local.appearance = { fontSize: 18, maxWidth: 800, lineHeight: 1.85, updatedAt: 500 }
      local.prefsUpdatedAt = 200
      local.customScalar = 'local-newer'
      local.customScalarUpdatedAt = 800
      local.customObj = { value: 'old', updatedAt: 100 }
      local.localOnly = 'keep-me'
      local.fallbackFlag = 'from-local'

      const remote = createDefaultSettings(100)
      remote.appearance = { fontSize: 16, maxWidth: 760, lineHeight: 1.4, updatedAt: 300 }
      remote.prefsUpdatedAt = 600
      remote.customScalar = 'remote-older'
      remote.customScalarUpdatedAt = 400
      remote.customObj = { value: 'winner', updatedAt: 700 }
      remote.remoteOnly = { a: 1 }
      remote.fallbackFlag = 'from-remote'

      const merged = mergeSettings(local, remote)
      expect(merged.appearance.lineHeight).toBe(1.85)
      expect(merged.customScalar).toBe('local-newer')
      expect(merged.customScalarUpdatedAt).toBe(800)
      expect(merged.customObj).toEqual({ value: 'winner', updatedAt: 700 })
      expect(merged.localOnly).toBe('keep-me')
      expect(merged.remoteOnly).toEqual({ a: 1 })
      expect(merged.fallbackFlag).toBe('from-remote')
    })

    it('chains custom settings mergers per bookId and allows unregistering', () => {
      const unregister = registerSettingsMerger((local, remote, baseMerged) => {
        const lPrefs = (local.bookPrefs ?? {}) as Record<
          string,
          { updatedAt: number; tag: string }
        >
        const rPrefs = (remote.bookPrefs ?? {}) as Record<
          string,
          { updatedAt: number; tag: string }
        >
        const out: Record<string, { updatedAt: number; tag: string }> = {}
        for (const id of new Set([...Object.keys(lPrefs), ...Object.keys(rPrefs)])) {
          const l = lPrefs[id]
          const r = rPrefs[id]
          if (l && r) {
            out[id] = r.updatedAt > l.updatedAt ? r : l
          } else {
            out[id] = (l ?? r)!
          }
        }
        return { ...baseMerged, bookPrefs: out }
      })

      const local: SyncedSettings = {
        ...createDefaultSettings(100),
        bookPrefs: {
          b1: { updatedAt: 500, tag: 'local-b1' },
          b2: { updatedAt: 100, tag: 'local-b2' }
        }
      }
      const remote: SyncedSettings = {
        ...createDefaultSettings(100),
        bookPrefs: {
          b1: { updatedAt: 300, tag: 'remote-b1' },
          b2: { updatedAt: 900, tag: 'remote-b2' },
          b3: { updatedAt: 400, tag: 'remote-b3' }
        }
      }

      const merged = mergeSettings(local, remote)
      expect(merged.bookPrefs).toEqual({
        b1: { updatedAt: 500, tag: 'local-b1' },
        b2: { updatedAt: 900, tag: 'remote-b2' },
        b3: { updatedAt: 400, tag: 'remote-b3' }
      })

      unregister()

      const remoteAfter = {
        ...remote,
        prefsUpdatedAt: 500
      }
      const mergedAfterUnregister = mergeExportBundles(
        { wordbooks: [], entries: [], settings: local, usage: [] },
        { wordbooks: [], entries: [], settings: remoteAfter, usage: [] }
      )
      expect(mergedAfterUnregister.settings.bookPrefs).toEqual(remote.bookPrefs)
    })
  })

  // 2. selectOccurrencesByBook & getOccurrencesByBook
  describe('selectOccurrencesByBook & getOccurrencesByBook', () => {
    it('filters by bookId, app, activeWordbookIds, and tombstones', async () => {
      const occMatch = makeExternalOcc('o1', 'book-1')
      const occOtherApp = makeExternalOcc('o2', 'book-1', 1000, {
        source: {
          kind: 'external',
          app: 'other-app',
          refId: 'book-1',
          label: 'Other'
        }
      })
      const occDeleted = makeExternalOcc('o3', 'book-1', 1000, {
        deleted: true,
        deletedAt: 2000
      })
      const occOtherBook = makeExternalOcc('o4', 'book-2')
      const occManual: Occurrence = {
        id: 'o5',
        context: 'Manual sentence',
        ranges: [[0, 6]],
        surface: ['Manual'],
        spellingParts: ['Manual'],
        source: { kind: 'manual', label: 'note' },
        note: '',
        createdAt: 1000,
        updatedAt: 1000
      }

      const entries: Entry[] = [
        makeEntry('e1', 'wb-active', 'pick up', [
          occMatch,
          occOtherApp,
          occDeleted,
          occOtherBook,
          occManual
        ]),
        makeEntry('e2', 'wb-active', 'ghost', [makeExternalOcc('o6', 'book-1')], {
          deleted: true,
          deletedAt: 3000
        }),
        makeEntry('e3', 'wb-deleted', 'deleted-wb-word', [
          makeExternalOcc('o7', 'book-1')
        ])
      ]

      const filtered = selectOccurrencesByBook(entries, 'book-1', {
        app: 'multialign',
        activeWordbookIds: new Set(['wb-active'])
      })
      expect(filtered.map((r) => r.occurrence.id)).toEqual(['o1'])

      const allIncluded = selectOccurrencesByBook(entries, 'book-1', {
        includeDeleted: true
      })
      expect(allIncluded.map((r) => r.occurrence.id)).toEqual([
        'o1',
        'o2',
        'o3',
        'o6',
        'o7'
      ])

      // Also verify IDB-backed getOccurrencesByBook filters deleted wordbooks automatically
      await saveWordbook(makeWordbook('wb-active', 'Active'), false)
      await saveWordbook(
        makeWordbook('wb-deleted', 'Deleted', { deleted: true, deletedAt: 5000 }),
        false
      )
      for (const e of entries) {
        await saveEntry(e, false)
      }

      const queried = await getOccurrencesByBook('book-1', { app: 'multialign' })
      expect(queried.map((r) => r.occurrence.id)).toEqual(['o1'])
    })
  })

  // 3. StorageExtension & VersionError fallback
  describe('StorageExtension, DB isolation & VersionError fallback', () => {
    it('isolates DB by name, creates extension stores/indexes, and falls back on VersionError', async () => {
      configureDatabase({ name: 'multialign-vocab' })
      expect(getDatabaseName()).toBe('multialign-vocab')

      let upgradeCalled = false
      registerStorageExtension({
        id: 'multialign',
        version: 2,
        stores: [
          {
            name: 'books',
            options: { keyPath: 'id' },
            indexes: [{ name: 'title', keyPath: 'title' }]
          },
          { name: 'bookIndex', options: { keyPath: 'id' } },
          { name: 'progress', options: { keyPath: 'bookId' } }
        ],
        upgrade: (_db, oldVer, newVer) => {
          upgradeCalled = true
          expect(oldVer).toBe(0)
          expect(newVer).toBe(2)
        },
        onExport: async (db) => ({
          books: await db.getAll('books')
        }),
        onImport: async (extData, _bundle, db) => {
          const books = Array.isArray(extData?.books) ? extData.books : []
          const tx = db.transaction('books', 'readwrite')
          for (const b of books) {
            await tx.store.put(b)
          }
          await tx.done
          return { outboxPaths: ['books/index.json'] }
        }
      })

      const db = await getDB()
      const storeNames = Array.from(db.objectStoreNames as unknown as Iterable<string>)
      expect(upgradeCalled).toBe(true)
      expect(storeNames).toContain('books')
      expect(storeNames).toContain('bookIndex')
      expect(storeNames).toContain('progress')

      await db.put('books' as never, { id: 'b1', title: 'Moby Dick' } as never)
      await db.put('progress' as never, { bookId: 'b1', segmentId: 'seg-3' } as never)

      const bundle = await exportAllDataBundle()
      expect(bundle.extensions?.multialign).toEqual({
        books: [{ id: 'b1', title: 'Moby Dick' }]
      })

      // Clear local data clears extension stores even without custom onClear
      await clearAllLocalData()
      expect(await db.getAll('books' as never)).toEqual([])
      expect(await db.getAll('progress' as never)).toEqual([])

      // Import restores extension data and appends outboxPaths
      const incoming: ExportBundle = {
        ...bundle,
        extensions: {
          multialign: {
            books: [{ id: 'b2', title: 'Imported Book' }]
          }
        }
      }
      await importDataBundle(incoming)
      expect(await db.getAll('books' as never)).toEqual([
        { id: 'b2', title: 'Imported Book' }
      ])
      const outbox = await getOutboxPaths()
      expect(outbox.map((o) => o.path)).toContain('books/index.json')

      // Simulate standalone lower-version client opening the same higher-version DB -> VersionError fallback
      await resetDBForTests({ clearExtensions: true, resetName: false })
      const downgradedDb = await getDB()
      expect(downgradedDb.version).toBe(2)
      expect(
        Array.from(downgradedDb.objectStoreNames as unknown as Iterable<string>)
      ).toContain('books')
    })
  })

  // 4. updateOccurrencesByBook & batchUpdateOccurrences
  describe('updateOccurrencesByBook & batchUpdateOccurrences', () => {
    it('updates occurrences in one entries tx, bumps updatedAt, queues outbox, and syncs entriesSignal', async () => {
      await saveWordbook(makeWordbook('wb-1', 'WB1'), false)
      await saveWordbook(makeWordbook('wb-2', 'WB2'), false)

      const e1 = makeEntry('e1', 'wb-1', 'lantern', [
        makeExternalOcc('occ-1', 'book-a', 5000, {
          translation: 'old-tr'
        })
      ])
      const e2 = makeEntry('e2', 'wb-2', 'harbor', [
        makeExternalOcc('occ-2', 'book-a', 2000),
        makeExternalOcc('occ-other', 'book-b', 2000)
      ])
      await saveEntry(e1, false)
      await saveEntry(e2, false)
      await refreshAppState(false)

      txLog.length = 0
      const res1 = await updateOccurrencesByBook(
        'book-a',
        (occ) => {
          if (occ.id === 'occ-other') return null
          return {
            translation: `relocated:${occ.id}`,
            source:
              occ.source.kind === 'external'
                ? {
                    ...occ.source,
                    payload: { ...occ.source.payload, segmentId: 'seg-99' }
                  }
                : occ.source
          }
        },
        { app: 'multialign' }
      )

      const entriesRwTxs1 = txLog.filter(
        (t) => t.mode === 'readwrite' && t.stores.includes('entries')
      )
      expect(entriesRwTxs1).toHaveLength(1)
      expect(res1.updatedOccurrenceCount).toBe(2)
      expect(res1.updatedEntryIds.sort()).toEqual(['e1', 'e2'])

      const outbox1 = (await getOutboxPaths()).map((o) => o.path).sort()
      expect(outbox1).toEqual([wordbookFilePath('wb-1'), wordbookFilePath('wb-2')].sort())

      // entriesSignal was synced automatically
      const sigOcc1 = entriesSignal.value
        .find((e) => e.id === 'e1')
        ?.occurrences.find((o) => o.id === 'occ-1')
      expect(sigOcc1?.translation).toBe('relocated:occ-1')
      expect(sigOcc1!.updatedAt).toBeGreaterThan(5000)

      // batchUpdateOccurrences with syncOutbox: false also handles single tx & monotonic timestamp
      const prevOcc1Ts = sigOcc1!.updatedAt
      vi.spyOn(Date, 'now').mockReturnValue(prevOcc1Ts - 50)
      txLog.length = 0
      const res2 = await batchUpdateOccurrences(
        [{ occurrenceId: 'occ-1', entryId: 'e1', patch: { note: 'batch-note' } }],
        { syncOutbox: false }
      )
      vi.restoreAllMocks()

      const entriesRwTxs2 = txLog.filter(
        (t) => t.mode === 'readwrite' && t.stores.includes('entries')
      )
      expect(entriesRwTxs2).toHaveLength(1)
      expect(res2).toEqual({ updatedOccurrenceCount: 1, updatedEntryIds: ['e1'] })
      const updatedSigOcc1 = entriesSignal.value
        .find((e) => e.id === 'e1')
        ?.occurrences.find((o) => o.id === 'occ-1')
      expect(updatedSigOcc1?.note).toBe('batch-note')
      expect(updatedSigOcc1?.updatedAt).toBe(prevOcc1Ts + 1)
    })
  })

  // 5. SyncFileExtension, priority, remote deletes & wordbook tombstone cleanup
  describe('SyncFileExtension & sync engine enhancements', () => {
    it('sorts remote pulls by priority, tombstones local entries of deleted wordbooks, handles remote deletes & push serialization', async () => {
      await updateDeviceLocal((local) => {
        local.github = {
          owner: 'u',
          repo: 'private-data',
          token: 'tok',
          branch: 'main'
        }
        local.syncedShas = {
          'books/deleted-remote.json': 'sha-old-book',
          'unmanaged/keep.json': 'sha-keep'
        }
      })
      await saveWordbook(makeWordbook('wb-alive', 'Alive'), false)
      await saveWordbook(makeWordbook('wb-to-delete', 'ToDelete'), false)
      await saveEntry(
        makeEntry('e-tombstone', 'wb-to-delete', 'ephemeral', [
          makeExternalOcc('o-ghost', 'book-1')
        ]),
        false
      )

      const pullOrder: string[] = []
      const remoteDeletedPaths: string[] = []
      const extStore: Record<string, unknown> = {}

      const unregisterIndex = registerSyncFileExtension({
        id: 'books-index',
        priority: 10,
        match: (p) => p === 'books/index.json',
        getInitialPaths: () => ['books/index.json'],
        pullAndMerge: async (path, remoteData) => {
          pullOrder.push(path)
          extStore[path] = remoteData
        },
        serializeForPush: async () => ({
          content: prettyJson({ books: ['b1'] }),
          summaryLabel: 'books-index'
        })
      })

      const unregisterBooks = registerSyncFileExtension({
        id: 'books-item',
        priority: 20,
        match: (p) => p.startsWith('books/') && p !== 'books/index.json',
        pullAndMerge: async (path, remoteData) => {
          pullOrder.push(path)
          extStore[path] = remoteData
        },
        onRemoteDelete: async (path) => {
          remoteDeletedPaths.push(path)
        },
        serializeForPush: async (path) => {
          if (path === 'books/to-delete.json') {
            return { content: null, summaryLabel: 'del-book' }
          }
          if (path === 'books/skip.json') {
            return undefined
          }
          return { content: prettyJson({ id: path }), summaryLabel: 'book-1' }
        }
      })

      const treeEntriesPosted: { path: string; sha: string | null }[] = []

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        if (url.endsWith('/repos/u/private-data') && method === 'GET') {
          return Response.json({ private: true, default_branch: 'main' })
        }
        if (url.includes('/git/refs/heads/main') && method === 'GET') {
          return Response.json({ object: { sha: 'commit-1' } })
        }
        if (url.includes('/git/commits/commit-1') && method === 'GET') {
          return Response.json({ tree: { sha: 'tree-1' } })
        }
        if (url.includes('/git/trees/tree-1?recursive=1') && method === 'GET') {
          return Response.json({
            sha: 'tree-1',
            tree: [
              { path: 'books/b1.json', type: 'blob', sha: 'sha-b1' },
              { path: 'wordbooks/index.json', type: 'blob', sha: 'sha-wb-idx' },
              { path: 'books/index.json', type: 'blob', sha: 'sha-bk-idx' },
              { path: 'settings.json', type: 'blob', sha: 'sha-settings' },
              { path: 'books/to-delete.json', type: 'blob', sha: 'sha-del' }
            ]
          })
        }
        if (url.includes('/contents/wordbooks/index.json')) {
          return new Response(
            JSON.stringify({
              wordbooks: [
                makeWordbook('wb-alive', 'Alive'),
                makeWordbook('wb-to-delete', 'ToDelete', {
                  deleted: true,
                  updatedAt: 1000,
                  deletedAt: Date.now() + 1000
                })
              ]
            })
          )
        }
        if (url.includes('/contents/settings.json')) {
          return new Response(JSON.stringify(createDefaultSettings(50)))
        }
        if (url.includes('/contents/books/index.json')) {
          return new Response(JSON.stringify({ books: ['b1'] }))
        }
        if (url.includes('/contents/books/b1.json')) {
          return new Response(JSON.stringify({ id: 'b1' }))
        }
        if (url.includes('/contents/books/to-delete.json')) {
          return new Response(JSON.stringify({ id: 'to-delete' }))
        }
        if (url.includes('/git/blobs') && method === 'POST') {
          return Response.json({ sha: 'new-blob-sha' })
        }
        if (url.includes('/git/trees') && method === 'POST') {
          const body = JSON.parse(String(init?.body)) as {
            tree: { path: string; sha: string | null }[]
          }
          treeEntriesPosted.push(...body.tree)
          return Response.json({ sha: 'tree-2' })
        }
        if (url.includes('/git/commits') && method === 'POST') {
          return Response.json({ sha: 'commit-2' })
        }
        if (url.includes('/git/refs/heads/main') && method === 'PATCH') {
          return Response.json({ object: { sha: 'commit-2' } })
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)

      // Enqueue extension pushes before syncing: update + delete + skip
      const { enqueueOutbox } = await import('../src/storage/repo')
      await enqueueOutbox([
        'books/index.json',
        'books/to-delete.json',
        'books/skip.json'
      ])

      await syncEngine.syncNow()
      const syncSt = syncEngine.getStatus()
      expect(syncSt.kind, syncSt.errorMessage).toBe('synced')

      // Priority order: books/index.json (10) & wordbooks/index.json (10) before settings.json (15) before books/*.json (20)
      const idxSettings = pullOrder.indexOf('books/index.json')
      const idxB1 = pullOrder.indexOf('books/b1.json')
      expect(idxSettings).toBe(0)
      expect(idxB1).toBeGreaterThan(idxSettings)

      // Deleted wordbook tombstoned local entries automatically
      const activeEntries = await getAllEntries(false)
      expect(activeEntries.find((e) => e.id === 'e-tombstone')).toBeUndefined()

      // Remote deletion callback invoked and syncedShas pruned only for managed path
      expect(remoteDeletedPaths).toEqual(['books/deleted-remote.json'])
      const localAfter = await getDeviceLocal()
      expect(localAfter.syncedShas['books/deleted-remote.json']).toBeUndefined()
      expect(localAfter.syncedShas['unmanaged/keep.json']).toBe('sha-keep')

      // Push batch serialized extension updates & null delete while skipping undefined
      expect(treeEntriesPosted).toEqual([
        {
          path: 'books/index.json',
          mode: '100644',
          type: 'blob',
          sha: 'new-blob-sha'
        },
        {
          path: 'books/to-delete.json',
          mode: '100644',
          type: 'blob',
          sha: null
        }
      ])
      expect(
        treeEntriesPosted.find((t) => t.path === 'books/skip.json')
      ).toBeUndefined()
      expect(localAfter.syncedShas['books/to-delete.json']).toBeUndefined()

      unregisterIndex()
      unregisterBooks()
    })

    it('includes extension getInitialPaths when initializing an empty repository', async () => {
      await updateDeviceLocal((local) => {
        local.github = {
          owner: 'u',
          repo: 'empty-data',
          token: 'tok',
          branch: 'main'
        }
      })
      await saveWordbook(makeWordbook('wb-init', 'Init'), false)

      const unregisterExt = registerSyncFileExtension({
        id: 'books-init',
        match: (p) => p === 'books/index.json',
        getInitialPaths: () => ['books/index.json'],
        pullAndMerge: async () => {},
        serializeForPush: async () => ({
          content: prettyJson({ books: [] }),
          summaryLabel: 'books-index'
        })
      })

      const treeEntriesPosted: { path: string; sha: string | null }[] = []
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        if (url.endsWith('/repos/u/empty-data') && method === 'GET') {
          return Response.json({ private: true, default_branch: 'main' })
        }
        if (url.includes('/git/refs/heads/main') && method === 'GET') {
          if (treeEntriesPosted.length === 0 && !init?.body) {
            // Return 404 before init, then commit-init after initializeEmptyRepo PUT
            const putCount = fetchMock.mock.calls.filter(
              (c) => (c[1]?.method ?? 'GET') === 'PUT'
            ).length
            return putCount === 0
              ? new Response(null, { status: 404 })
              : Response.json({ object: { sha: 'commit-init' } })
          }
          return Response.json({ object: { sha: 'commit-init' } })
        }
        if (url.includes('/contents/wordbooks/index.json') && method === 'PUT') {
          return Response.json({
            commit: { sha: 'commit-init' },
            content: { sha: 'blob-idx' }
          })
        }
        if (url.includes('/git/commits/commit-init') && method === 'GET') {
          return Response.json({ tree: { sha: 'tree-init' } })
        }
        if (url.includes('/git/trees/tree-init?recursive=1') && method === 'GET') {
          return Response.json({
            sha: 'tree-init',
            tree: [{ path: 'wordbooks/index.json', type: 'blob', sha: 'blob-idx' }]
          })
        }
        if (url.includes('/git/blobs') && method === 'POST') {
          return Response.json({ sha: 'blob-new' })
        }
        if (url.includes('/git/trees') && method === 'POST') {
          const body = JSON.parse(String(init?.body)) as {
            tree: { path: string; sha: string | null }[]
          }
          treeEntriesPosted.push(...body.tree)
          return Response.json({ sha: 'tree-2' })
        }
        if (url.includes('/git/commits') && method === 'POST') {
          return Response.json({ sha: 'commit-2' })
        }
        if (url.includes('/git/refs/heads/main') && method === 'PATCH') {
          return Response.json({ object: { sha: 'commit-2' } })
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)

      await syncEngine.syncNow()
      expect(syncEngine.getStatus().kind).toBe('synced')
      expect(treeEntriesPosted.map((t) => t.path)).toEqual(
        expect.arrayContaining([
          'settings.json',
          'usage.json',
          'wordbooks/wb-init.json',
          'books/index.json'
        ])
      )
      unregisterExt()
    })
  })

  // 6. LookupModal defaults, LookupModalHost, dictBaseUrl, router & UI config
  describe('LookupModal defaults, LookupModalHost & host configuration helpers', () => {
    it('computes omitted spellingParts, lang, and query cleanly', () => {
      const defaults = resolveLookupModalDefaults({
        context: 'She looked up the word and called out.',
        ranges: [
          [4, 10],
          [11, 13],
          [27, 33]
        ],
        surface: ['looked', 'up', 'called'],
        source: {
          kind: 'external',
          app: 'multialign',
          refId: 'b1',
          label: 'Book'
        }
      })

      expect(defaults.mode).toBe('lookup')
      expect(defaults.lang).toBe('en')
      expect(defaults.spellingParts).toEqual(['looked up', 'called'])
      expect(defaults.query).toBe('looked up called')
      expect(defaults.translation).toBe('')
    })

    it('manages openLookupModal / closeLookupModal signal state', () => {
      const closedCalls: number[] = []
      openLookupModal({
        context: 'Hello world',
        ranges: [[0, 5]],
        surface: ['Hello'],
        source: { kind: 'external', app: 'multialign', refId: 'b1', label: 'B1' },
        onClose: () => closedCalls.push(1)
      })
      expect(lookupModalHostSignal.value?.params.surface).toEqual(['Hello'])
      closeLookupModal()
      expect(lookupModalHostSignal.value).toBeNull()
      expect(closedCalls).toEqual([1])
    })

    it('supports setWordshkDictBaseUrl, setCustomNavigate, lockUiLang, and onAppStateRefresh', async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/ContextVocab/dict/wordshk-index.json') {
          return Response.json({
            version: 1,
            entryCount: 1,
            maxWordLen: 2,
            s2t: ['', ''],
            hw: { 唔該: 1 }
          })
        }
        if (url === '/ContextVocab/dict/shards/01.json') {
          return Response.json({
            '1': [[['唔該', ['m4 goi1']]], 0, [[['interj'], [], 'thank you', null]]]
          })
        }
        throw new Error(`Unexpected dict url: ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)

      setWordshkDictBaseUrl('/ContextVocab/dict')
      const outcome = await lookupWordshk('唔該')
      expect(outcome.kind).toBe('ok')
      expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
        '/ContextVocab/dict/wordshk-index.json',
        '/ContextVocab/dict/shards/01.json'
      ])

      const navEvents: string[] = []
      setCustomNavigate((vocabPath) => navEvents.push(vocabPath))
      navigate('/entries/e-123')
      expect(navEvents).toEqual(['/entries/e-123'])

      // Runtime UI lock does not overwrite underlying synced settings.uiLang
      const settingsEn: SyncedSettings = {
        ...createDefaultSettings(100),
        uiLang: 'en',
        uiLangUpdatedAt: 200
      }
      settingsSignal.value = settingsEn
      configureVocabUI({ lockUiLang: 'zh', supportedTargetLangs: ['en'] })
      expect(uiLangSignal.value).toBe('zh')
      await setUiLang('en')
      expect(settingsSignal.value.uiLang).toBe('en')

      // onAppStateRefresh runs after refreshAppState
      let refreshedCount = 0
      const unsubRefresh = onAppStateRefresh(() => {
        refreshedCount++
      })
      await refreshAppState(false)
      expect(refreshedCount).toBe(1)
      expect(settingsSignal.value.appearance.lineHeight ?? DEFAULT_LINE_HEIGHT).toBe(
        DEFAULT_LINE_HEIGHT
      )
      unsubRefresh()
    })
  })
})
