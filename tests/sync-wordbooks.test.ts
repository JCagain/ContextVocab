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
    delete: async (storeName: string, key: unknown) => {
      const s = state.stores.get(storeName)
      if (!s) throw new Error(`Object store not found: ${storeName}`)
      s.records.delete(encodeKey(key))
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
        const err = new Error('VersionError')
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

import { createInitialCardState } from '../src/core/review'
import {
  CURRENT_SYNC_SCHEMA_VERSION,
  createDefaultSettings,
  type Entry,
  type WordbookMeta
} from '../src/core/types'
import { configureDatabase, getDB, resetDBForTests } from '../src/storage/db'
import {
  createWordbook,
  deleteWordbook,
  ensureDefaultWordbook,
  getAllEntries,
  getAllWordbooks,
  getDeviceLocal,
  getOutboxPaths,
  getSyncedSettings,
  repairLocalData,
  PATH_WORDBOOK_INDEX,
  saveEntry,
  saveWordbook,
  updateDeviceLocal,
  updateWordbook,
  wordbookFilePath
} from '../src/storage/repo'
import { prettyJson, syncEngine } from '../src/sync/engine'

interface MockRemoteFile {
  content: string
  sha: string
}

interface MockGitHubServer {
  commitSeq: number
  currentCommitSha: string
  files: Map<string, MockRemoteFile>
  blobsBySha: Map<string, string>
  commits: { message: string; tree: { path: string; sha: string | null }[] }[]
  fetchCalls: { url: string; method: string; cache?: RequestCache }[]
  setFile: (path: string, content: string) => string
  deleteFile: (path: string) => void
  installFetch: () => void
}

function createMockGitHubServer(initialFiles: Record<string, string> = {}): MockGitHubServer {
  let blobSeq = 0
  const files = new Map<string, MockRemoteFile>()
  const blobsBySha = new Map<string, string>()

  const server: MockGitHubServer = {
    commitSeq: 1,
    currentCommitSha: 'commit-1',
    files,
    blobsBySha,
    commits: [],
    fetchCalls: [],
    setFile(path: string, content: string) {
      const sha = `blob-${++blobSeq}`
      files.set(path, { content, sha })
      blobsBySha.set(sha, content)
      return sha
    },
    deleteFile(path: string) {
      files.delete(path)
    },
    installFetch() {
      let pendingTreeEntries: { path: string; sha: string | null }[] = []
      const fetchMock = vi.fn(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input)
          const method = init?.method ?? 'GET'
          server.fetchCalls.push({ url, method, cache: init?.cache })

          if (url.endsWith('/repos/u/data-repo') && method === 'GET') {
            return Response.json({ private: true, default_branch: 'main' })
          }
          if (url.includes('/git/refs/heads/main') && method === 'GET') {
            return Response.json({ object: { sha: server.currentCommitSha } })
          }
          if (url.includes('/git/commits/') && method === 'GET') {
            return Response.json({ tree: { sha: `tree-${server.commitSeq}` } })
          }
          if (url.includes('/git/trees/') && method === 'GET') {
            return Response.json({
              sha: `tree-${server.commitSeq}`,
              tree: Array.from(server.files.entries()).map(([path, f]) => ({
                path,
                type: 'blob',
                sha: f.sha
              }))
            })
          }
          if (url.includes('/contents/') && method === 'GET') {
            const match = url.match(/\/contents\/([^?]+)/)
            const path = match ? decodeURIComponent(match[1]) : ''
            const file = server.files.get(path)
            if (!file) return new Response(null, { status: 404 })
            return new Response(file.content, { status: 200 })
          }
          if (url.includes('/git/blobs') && method === 'POST') {
            const body = JSON.parse(String(init?.body)) as { content: string }
            const sha = `blob-${++blobSeq}`
            server.blobsBySha.set(sha, body.content)
            return Response.json({ sha })
          }
          if (url.includes('/git/trees') && method === 'POST') {
            const body = JSON.parse(String(init?.body)) as {
              tree: { path: string; sha: string | null }[]
            }
            pendingTreeEntries = body.tree
            return Response.json({ sha: `tree-next-${server.commitSeq + 1}` })
          }
          if (url.includes('/git/commits') && method === 'POST') {
            const body = JSON.parse(String(init?.body)) as { message: string }
            server.commits.push({
              message: body.message,
              tree: pendingTreeEntries
            })
            for (const entry of pendingTreeEntries) {
              if (entry.sha === null) {
                server.files.delete(entry.path)
              } else {
                const content = server.blobsBySha.get(entry.sha) ?? ''
                server.files.set(entry.path, { content, sha: entry.sha })
              }
            }
            server.commitSeq++
            server.currentCommitSha = `commit-${server.commitSeq}`
            return Response.json({ sha: server.currentCommitSha })
          }
          if (url.includes('/git/refs/heads/main') && method === 'PATCH') {
            return Response.json({ object: { sha: server.currentCommitSha } })
          }
          throw new Error(`Unexpected fetch: ${method} ${url}`)
        }
      )
      vi.stubGlobal('fetch', fetchMock)
    }
  }

  for (const [path, content] of Object.entries(initialFiles)) {
    server.setFile(path, content)
  }
  return server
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

function makeEntry(
  id: string,
  wordbookId: string,
  key: string,
  overrides: Partial<Entry> = {}
): Entry {
  return {
    id,
    wordbookId,
    lang: 'en',
    key,
    status: 'ok',
    query: key,
    metaUpdatedAt: 1000,
    occurrences: [],
    card: createInitialCardState(1000),
    createdAt: 1000,
    ...overrides
  }
}

async function configureSyncRepo() {
  await updateDeviceLocal((local) => {
    local.github = {
      owner: 'u',
      repo: 'data-repo',
      token: 'tok',
      branch: 'main'
    }
  })
}

describe('sync wordbooks, placeholders, and remote validation', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', {})
    vi.stubGlobal('navigator', { onLine: true, language: 'zh-CN' })
    fakeDbRegistry.clear()
    await resetDBForTests({ clearExtensions: true, resetName: true })
    configureDatabase({ name: `test-sync-wb-${Math.random()}` })
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await resetDBForTests({ clearExtensions: true, resetName: true })
  })

  it('repairs incomplete local records without renaming keys or queuing uploads', async () => {
    const db = await getDB()
    await db.put('wordbooks', { id: ' book ' } as WordbookMeta)
    await db.put('entries', {
      id: ' old ', wordbookId: ' book ', query: 'weather', hostNote: 'preserved',
      dict: { items: [null, { hw: 'weather' }] }
    } as unknown as Entry)
    await db.put('settings', {
      savedLabels: { items: 'invalid' }, bookPrefs: { layout: 'wide' }
    } as unknown as ReturnType<typeof createDefaultSettings>, 'synced')

    expect(await repairLocalData()).toEqual({ wordbooks: 1, entries: 1 })
    expect(await repairLocalData()).toEqual({ wordbooks: 0, entries: 0 })
    expect(await getAllEntries()).toMatchObject([{
      id: ' old ', wordbookId: ' book ', query: 'weather', key: 'weather',
      hostNote: 'preserved', occurrences: [], card: { fsrs: { reps: 0 } },
      dict: { items: [{ hw: 'weather', defs: [] }] }
    }])
    expect(await getAllWordbooks()).toMatchObject([{ id: ' book ', name: 'book' }])
    expect(await getSyncedSettings()).toMatchObject({
      fsrs: createDefaultSettings().fsrs, savedLabels: { items: [] }, bookPrefs: { layout: 'wide' }
    })
    expect(await getOutboxPaths()).toEqual([])
  })

  it('merges a legacy local entry with its remote version and reports first-sync status', async () => {
    const db = await getDB()
    await db.put('entries', { id: 'old', wordbookId: 'wb', key: 'old' } as Entry)
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({ wordbooks: [makeWordbook('wb', 'Remote')] }),
      'wordbooks/wb.json': prettyJson({ entries: [makeEntry('old', 'wb', 'remote')] })
    })
    server.installFetch()
    await configureSyncRepo()
    await syncEngine.refreshStatus()
    expect(syncEngine.getStatus()).toMatchObject({ kind: 'pending', pendingCount: 0, lastSyncAt: 0 })
    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')
    expect(await getAllEntries()).toMatchObject([{ id: 'old', key: 'remote' }])
    expect(server.commits).toHaveLength(0)
  })

  it('pulls an unchanged file when its book is registered later, including cached v2 files', async () => {
    const path = 'wordbooks/wb.json'
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({ wordbooks: [] }),
      [path]: prettyJson({ entries: [makeEntry('e', 'wb', 'garnish')] })
    })
    server.installFetch()
    await configureSyncRepo()
    await syncEngine.syncNow()
    expect((await getDeviceLocal()).syncedShas[path]).toBeUndefined()
    expect(await getAllEntries()).toEqual([])

    const indexSha = server.setFile(PATH_WORDBOOK_INDEX, prettyJson({
      wordbooks: [makeWordbook('wb', 'Bartender Interview')]
    }))
    await updateDeviceLocal((local) => {
      local.syncSchemaVersion = 2
      local.syncedShas[path] = server.files.get(path)!.sha
      local.syncedShas[PATH_WORDBOOK_INDEX] = indexSha
    })
    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')
    expect(await getAllWordbooks()).toMatchObject([{ id: 'wb' }])
    expect(await getAllEntries()).toMatchObject([{ key: 'garnish' }])
    expect(server.commits).toHaveLength(0)
  })

  it('1. discards unpromoted default placeholder on new-device sync without pushing a duplicate wordbook', async () => {
    const placeholder = await ensureDefaultWordbook('en', '默认单词本')
    expect(await getOutboxPaths()).toEqual([])
    const localBefore = await getDeviceLocal()
    expect(localBefore.autoWordbookIds).toEqual([placeholder.id])

    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({
        wordbooks: [makeWordbook('wb-remote', '我的主单词本')]
      }),
      'wordbooks/wb-remote.json': prettyJson({
        wordbookId: 'wb-remote',
        entries: [makeEntry('e-1', 'wb-remote', 'hello')]
      }),
      'settings.json': prettyJson(createDefaultSettings(100)),
      'usage.json': prettyJson({ days: [] })
    })
    server.installFetch()
    await configureSyncRepo()

    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')
    expect(server.commits).toHaveLength(0)

    const wbs = await getAllWordbooks(true)
    expect(wbs.map((w) => w.id)).toEqual(['wb-remote'])
    const localAfter = await getDeviceLocal()
    expect(localAfter.autoWordbookIds).toEqual([])
    expect(localAfter.syncedWordbookIds).toEqual(['wb-remote'])
  })

  it('2. promotes placeholder when an entry is saved or when renamed so it syncs to remote', async () => {
    const placeholderA = await ensureDefaultWordbook('en', '默认单词本')
    await saveEntry(makeEntry('e-local', placeholderA.id, 'spark'), true)

    const outboxAfterEntry = await getOutboxPaths()
    expect(outboxAfterEntry.map((o) => o.path)).toEqual(
      expect.arrayContaining([
        PATH_WORDBOOK_INDEX,
        wordbookFilePath(placeholderA.id)
      ])
    )
    expect((await getDeviceLocal()).autoWordbookIds).toEqual([])

    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({
        wordbooks: [makeWordbook('wb-remote', 'Remote Book')]
      }),
      'wordbooks/wb-remote.json': prettyJson({
        wordbookId: 'wb-remote',
        entries: []
      })
    })
    server.installFetch()
    await configureSyncRepo()

    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')
    expect(server.commits).toHaveLength(1)

    const remoteIndex = JSON.parse(
      server.files.get(PATH_WORDBOOK_INDEX)!.content
    ) as { wordbooks: WordbookMeta[] }
    expect(remoteIndex.wordbooks.map((w) => w.id)).toEqual(
      expect.arrayContaining(['wb-remote', placeholderA.id])
    )

    // Also test renaming promotes a placeholder
    fakeDbRegistry.clear()
    await resetDBForTests({ clearExtensions: true, resetName: true })
    configureDatabase({ name: `test-sync-rename-${Math.random()}` })
    const placeholderB = await ensureDefaultWordbook('en', '默认单词本')
    await updateWordbook(placeholderB.id, 'Renamed Book')
    expect((await getDeviceLocal()).autoWordbookIds).toEqual([])
    expect((await getOutboxPaths()).map((o) => o.path)).toContain(
      PATH_WORDBOOK_INDEX
    )
  })

  it('3. hard-deletes an unpromoted empty placeholder locally without queuing outbox or creating tombstones', async () => {
    const placeholder = await ensureDefaultWordbook('en', '默认单词本')
    await deleteWordbook(placeholder.id)

    expect(await getAllWordbooks(true)).toEqual([])
    expect(await getOutboxPaths()).toEqual([])
    expect((await getDeviceLocal()).autoWordbookIds).toEqual([])
  })

  it('4. removes deleted wordbook completely from wordbooks/index.json and deletes its remote JSON file', async () => {
    const wb1 = makeWordbook('wb-1', 'Keep')
    const wb2 = makeWordbook('wb-2', 'RemoveMe')
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({ wordbooks: [wb1, wb2] }),
      'wordbooks/wb-1.json': prettyJson({ wordbookId: 'wb-1', entries: [] }),
      'wordbooks/wb-2.json': prettyJson({
        wordbookId: 'wb-2',
        entries: [makeEntry('e-del', 'wb-2', 'gone')]
      })
    })
    server.installFetch()
    await configureSyncRepo()

    // Pull initial state
    await syncEngine.syncNow()
    expect((await getAllWordbooks(false)).map((w) => w.id)).toEqual([
      'wb-1',
      'wb-2'
    ])

    // Delete wb-2 and sync
    await deleteWordbook('wb-2')
    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')

    const remoteIndex = JSON.parse(
      server.files.get(PATH_WORDBOOK_INDEX)!.content
    ) as { wordbooks: WordbookMeta[] }
    expect(remoteIndex.wordbooks.map((w) => w.id)).toEqual(['wb-1'])
    expect(remoteIndex.wordbooks.some((w) => w.deleted)).toBe(false)
    expect(server.files.has('wordbooks/wb-2.json')).toBe(false)
    expect((await getAllWordbooks(true)).map((w) => w.id)).toEqual(['wb-1'])
    expect((await getDeviceLocal()).syncedWordbookIds).toEqual(['wb-1'])
  })

  it('5. second synced device removes wordbooks absent from remote index, tombstones entries, and keeps offline-created wordbooks', async () => {
    const wb1 = makeWordbook('wb-1', 'Keep')
    const wb2 = makeWordbook('wb-2', 'DeletedElsewhere')
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({ wordbooks: [wb1, wb2] }),
      'wordbooks/wb-1.json': prettyJson({ wordbookId: 'wb-1', entries: [] }),
      'wordbooks/wb-2.json': prettyJson({
        wordbookId: 'wb-2',
        entries: [makeEntry('e-2', 'wb-2', 'obsolete')]
      })
    })
    server.installFetch()
    await configureSyncRepo()

    // Initial sync
    await syncEngine.syncNow()
    expect((await getAllWordbooks(false)).map((w) => w.id)).toEqual([
      'wb-1',
      'wb-2'
    ])

    // Create an offline wordbook on Device B while remote deletes wb-2
    const wbOffline = await createWordbook('Offline Book')
    server.setFile(PATH_WORDBOOK_INDEX, prettyJson({ wordbooks: [wb1] }))
    server.deleteFile('wordbooks/wb-2.json')

    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')

    const localWbs = await getAllWordbooks(true)
    expect(localWbs.map((w) => w.id)).toEqual(['wb-1', wbOffline.id])
    const activeEntries = await getAllEntries(false)
    expect(activeEntries.find((e) => e.id === 'e-2')).toBeUndefined()

    const remoteIndex = JSON.parse(
      server.files.get(PATH_WORDBOOK_INDEX)!.content
    ) as { wordbooks: WordbookMeta[] }
    expect(remoteIndex.wordbooks.map((w) => w.id)).toEqual([
      'wb-1',
      wbOffline.id
    ])
  })

  it('6. handles concurrent remote rename + local delete without resurrecting deleted wordbook', async () => {
    const wb1 = makeWordbook('wb-1', 'Original', { updatedAt: 1000 })
    const wb2 = makeWordbook('wb-2', 'ToDelete', { updatedAt: 1000 })
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({ wordbooks: [wb1, wb2] }),
      'wordbooks/wb-1.json': prettyJson({ wordbookId: 'wb-1', entries: [] }),
      'wordbooks/wb-2.json': prettyJson({ wordbookId: 'wb-2', entries: [] })
    })
    server.installFetch()
    await configureSyncRepo()

    await syncEngine.syncNow()

    // Device A deletes wb-2 while Device B renames wb-1 on remote
    await deleteWordbook('wb-2')
    server.setFile(
      PATH_WORDBOOK_INDEX,
      prettyJson({
        wordbooks: [
          makeWordbook('wb-1', 'RenamedOnRemote', { updatedAt: 5000 }),
          wb2
        ]
      })
    )

    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')

    const localWbs = await getAllWordbooks(true)
    expect(localWbs).toHaveLength(1)
    expect(localWbs[0].id).toBe('wb-1')
    expect(localWbs[0].name).toBe('RenamedOnRemote')

    const remoteIndex = JSON.parse(
      server.files.get(PATH_WORDBOOK_INDEX)!.content
    ) as { wordbooks: WordbookMeta[] }
    expect(remoteIndex.wordbooks.map((w) => w.id)).toEqual(['wb-1'])
    expect(server.files.has('wordbooks/wb-2.json')).toBe(false)
  })

  it('7. still honors legacy deleted:true tombstones on pull and strips them on next index push', async () => {
    const now = Date.now()
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({
        wordbooks: [
          makeWordbook('wb-keep', 'Keep'),
          makeWordbook('wb-legacy-del', 'LegacyDeleted', {
            deleted: true,
            updatedAt: now - 5000,
            deletedAt: now + 5000
          })
        ]
      }),
      'wordbooks/wb-keep.json': prettyJson({ wordbookId: 'wb-keep', entries: [] })
    })
    server.installFetch()
    await saveWordbook(makeWordbook('wb-legacy-del', 'LegacyDeleted'), false)
    await saveEntry(makeEntry('e-legacy', 'wb-legacy-del', 'ghost'), false)
    await configureSyncRepo()

    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')
    expect((await getAllWordbooks(false)).map((w) => w.id)).toEqual(['wb-keep'])
    expect(await getAllEntries(false)).toEqual([])

    // Next push of index strips deleted:true legacy entries
    await createWordbook('Fresh Book')
    await syncEngine.syncNow()
    const remoteIndex = JSON.parse(
      server.files.get(PATH_WORDBOOK_INDEX)!.content
    ) as { wordbooks: WordbookMeta[] }
    expect(remoteIndex.wordbooks.some((w) => w.deleted)).toBe(false)
    expect(remoteIndex.wordbooks.map((w) => w.name)).toEqual([
      'Keep',
      'Fresh Book'
    ])
  })

  it('8. migrates legacy device (lastPullAt > 0, no syncSchemaVersion) once to recover from stale cache and detect remote deletes', async () => {
    const wbKeep = makeWordbook('wb-keep', 'Keep', { createdAt: 100 })
    const wbDeletedRemotely = makeWordbook('wb-gone', 'Gone', { createdAt: 200 })
    const wbNewRemote = makeWordbook('wb-new-remote', 'NewRemote', {
      createdAt: 300
    })

    await saveWordbook(wbKeep, false)
    await saveWordbook(wbDeletedRemotely, false)
    await saveEntry(makeEntry('e-gone', 'wb-gone', 'vanish'), false)

    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({
        wordbooks: [wbKeep, wbNewRemote]
      }),
      'wordbooks/wb-keep.json': prettyJson({ wordbookId: 'wb-keep', entries: [] }),
      'wordbooks/wb-new-remote.json': prettyJson({
        wordbookId: 'wb-new-remote',
        entries: [makeEntry('e-new', 'wb-new-remote', 'appear')]
      })
    })
    const sameIndexSha = server.files.get(PATH_WORDBOOK_INDEX)!.sha
    server.installFetch()

    // Simulate pre-v2.1.2 browser whose syncedShas had a poisoned index SHA
    await updateDeviceLocal((local) => {
      local.github = {
        owner: 'u',
        repo: 'data-repo',
        token: 'tok',
        branch: 'main'
      }
      local.lastPullAt = 500
      local.lastPushAt = 500
      local.syncedShas = {
        [PATH_WORDBOOK_INDEX]: sameIndexSha,
        'wordbooks/wb-keep.json': server.files.get('wordbooks/wb-keep.json')!.sha,
        'wordbooks/wb-gone.json': 'old-gone-sha',
        'books/index.json': 'ext-sha-keep'
      }
      delete local.syncSchemaVersion
      delete local.syncedWordbookIds
    })

    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')

    const localAfter = await getDeviceLocal()
    expect(localAfter.syncSchemaVersion).toBe(CURRENT_SYNC_SCHEMA_VERSION)
    // Extension SHA preserved, deleted remote wordbook SHA pruned
    expect(localAfter.syncedShas['books/index.json']).toBe('ext-sha-keep')
    expect(localAfter.syncedShas['wordbooks/wb-gone.json']).toBeUndefined()

    const wbs = await getAllWordbooks(false)
    expect(wbs.map((w) => w.id)).toEqual(['wb-keep', 'wb-new-remote'])
    const entries = await getAllEntries(false)
    expect(entries.map((e) => e.id)).toEqual(['e-new'])
  })

  it('9. pulls manually authored remote wordbook (pub-bartender-interview) with ISO timestamps and defaults, using cache: no-store and commitSha ref', async () => {
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: prettyJson({
        wordbooks: [
          {
            id: 'pub-bartender-interview',
            name: 'Bartender Interview',
            createdAt: '2026-12-01T10:00:00Z'
          }
        ]
      }),
      'wordbooks/pub-bartender-interview.json': prettyJson({
        entries: [
          {
            id: 'ent-1',
            key: 'garnish',
            createdAt: '2026-12-01T10:05:00Z',
            occurrences: [
              {
                id: 'occ-1',
                context: 'Add a citrus garnish to the rim.',
                ranges: [[13, 20]],
                surface: ['garnish']
              }
            ]
          }
        ]
      })
    })
    server.installFetch()
    await configureSyncRepo()

    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')

    const wbs = await getAllWordbooks(false)
    expect(wbs).toHaveLength(1)
    expect(wbs[0].id).toBe('pub-bartender-interview')
    expect(wbs[0].kind).toBe('manual')

    const entries = await getAllEntries(false)
    expect(entries).toHaveLength(1)
    expect(entries[0].wordbookId).toBe('pub-bartender-interview')
    expect(entries[0].key).toBe('garnish')
    expect(entries[0].status).toBe('pending')
    expect(entries[0].card.stage).toBe('recognition')

    // Verify all fetch calls used cache: 'no-store' and /contents/ pinned ?ref=commit-1
    for (const call of server.fetchCalls) {
      expect(call.cache).toBe('no-store')
    }
    const contentCalls = server.fetchCalls.filter((c) =>
      c.url.includes('/contents/')
    )
    expect(contentCalls.length).toBeGreaterThanOrEqual(2)
    for (const c of contentCalls) {
      expect(c.url).toContain(`ref=${server.currentCommitSha}`)
    }
  })

  it('10. surfaces explicit sync error and does not poison syncedShas when remote JSON or schema is invalid', async () => {
    const server = createMockGitHubServer({
      [PATH_WORDBOOK_INDEX]: '{ invalid json',
      'wordbooks/bad-wb.json': prettyJson({ wordbookId: 'bad-wb' })
    })
    server.installFetch()
    await configureSyncRepo()

    await syncEngine.syncNow()
    const st1 = syncEngine.getStatus()
    expect(st1.kind).toBe('error')
    expect(st1.errorMessage).toContain(PATH_WORDBOOK_INDEX)
    expect(st1.errorMessage).toContain('JSON 格式错误')
    expect((await getDeviceLocal()).syncedShas[PATH_WORDBOOK_INDEX]).toBeUndefined()

    // Fix index.json, break wordbooks/bad-wb.json schema (missing entries array)
    server.setFile(
      PATH_WORDBOOK_INDEX,
      prettyJson({ wordbooks: [makeWordbook('bad-wb', 'Bad Book')] })
    )
    await syncEngine.syncNow()
    const st2 = syncEngine.getStatus()
    expect(st2.kind).toBe('error')
    expect(st2.errorMessage).toContain('wordbooks/bad-wb.json')
    expect(st2.errorMessage).toContain('entries')
    expect((await getDeviceLocal()).syncedShas['wordbooks/bad-wb.json']).toBeUndefined()

    // Now fix wordbooks/bad-wb.json -> recovers cleanly to 'synced'
    server.setFile(
      'wordbooks/bad-wb.json',
      prettyJson({
        wordbookId: 'bad-wb',
        entries: [makeEntry('e-ok', 'bad-wb', 'recovered')]
      })
    )
    await syncEngine.syncNow()
    expect(syncEngine.getStatus().kind).toBe('synced')
    expect((await getAllEntries(false)).map((e) => e.key)).toEqual(['recovered'])
  })
})
