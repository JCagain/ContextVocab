import {
  mergeEntries,
  mergeSettings,
  mergeUsage,
  mergeWordbooks
} from '../core/merge'
import { createInitialCardState } from '../core/review'
import {
  CURRENT_SYNC_SCHEMA_VERSION,
  type CardState,
  type DeviceLocal,
  type Entry,
  type EntryStatus,
  type Occurrence,
  type OccurrenceSource,
  type SyncStatusInfo,
  type SyncedSettings,
  type UsageFile,
  type WordbookDataFile,
  type WordbookIndexFile,
  type WordbookMeta
} from '../core/types'
import { getDB } from '../storage/db'
import {
  clearOutboxIds,
  enqueueOutbox,
  getAllEntries,
  getAllUsage,
  getAllWordbooks,
  getDeviceLocal,
  getEntriesByWordbook,
  getOutboxPaths,
  getSyncedSettings,
  onLocalMutation,
  PATH_SETTINGS,
  PATH_USAGE,
  PATH_WORDBOOK_INDEX,
  updateDeviceLocal,
  wordbookFilePath
} from '../storage/repo'
import {
  commitFilesBatch,
  getBranchHead,
  getRawFileContent,
  getRecursiveTree,
  GitHubApiError,
  initializeEmptyRepo,
  testGitHubConnection,
  type FileCommitChange,
  type GitHubConfig
} from './github'

const PUSH_DEBOUNCE_MS = 5_000
const VISIBILITY_PULL_INTERVAL_MS = 5 * 60 * 1000
const RETRY_BACKOFF_MS = [30_000, 120_000, 600_000]
const MAX_CONFLICT_RETRIES = 3

export interface SyncPushResult {
  content: string | null
  summaryLabel?: string
}

export interface SyncFileExtension {
  id: string
  priority?: number
  match: (path: string) => boolean
  getInitialPaths?: () => Promise<string[]> | string[]
  pullAndMerge: (path: string, remoteData: unknown, now: number) => Promise<void>
  onRemoteDelete?: (path: string, now: number) => Promise<void>
  serializeForPush: (
    path: string,
    ctx: { remoteExists: boolean; now: number }
  ) => Promise<SyncPushResult | undefined>
}

const syncFileExtensions = new Map<string, SyncFileExtension>()

export function registerSyncFileExtension(ext: SyncFileExtension): () => void {
  syncFileExtensions.set(ext.id, ext)
  return () => {
    syncFileExtensions.delete(ext.id)
  }
}

function isBuiltinManagedPath(path: string): boolean {
  if (
    path === PATH_WORDBOOK_INDEX ||
    path === PATH_SETTINGS ||
    path === PATH_USAGE
  ) {
    return true
  }
  return /^wordbooks\/[^/]+\.json$/.test(path)
}

function findSyncExtension(path: string): SyncFileExtension | undefined {
  for (const ext of syncFileExtensions.values()) {
    if (ext.match(path)) return ext
  }
  return undefined
}

function isManagedPath(path: string): boolean {
  return isBuiltinManagedPath(path) || findSyncExtension(path) !== undefined
}

function getPathPullPriority(path: string): number {
  if (path === PATH_WORDBOOK_INDEX) return 10
  if (isBuiltinManagedPath(path)) return 15
  const ext = findSyncExtension(path)
  return ext?.priority ?? 100
}

function isConfigured(local: DeviceLocal): boolean {
  const { owner, repo, token } = local.github
  return Boolean(owner.trim() && repo.trim() && token.trim())
}

export function prettyJson(data: unknown): string {
  return JSON.stringify(data, null, 2) + '\n'
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
}

function normalizeTimestamp(val: unknown, fallback: number): number {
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

function normalizeFiniteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback
}

function normalizeOccurrenceSource(raw: unknown): OccurrenceSource {
  if (isPlainRecord(raw) && raw.kind === 'external') {
    return {
      kind: 'external',
      app: typeof raw.app === 'string' ? raw.app : '',
      refId: typeof raw.refId === 'string' ? raw.refId : '',
      label: typeof raw.label === 'string' ? raw.label : '',
      ...(isPlainRecord(raw.payload) ? { payload: raw.payload } : {})
    }
  }
  if (isPlainRecord(raw) && typeof raw.label === 'string' && raw.label.trim()) {
    return { kind: 'manual', label: raw.label }
  }
  return { kind: 'manual' }
}

function normalizeOccurrences(raw: unknown, fallbackTs: number): Occurrence[] {
  if (!Array.isArray(raw)) return []
  const result: Occurrence[] = []
  for (const item of raw) {
    if (!isPlainRecord(item)) continue
    const createdAt = normalizeTimestamp(item.createdAt, fallbackTs)
    const updatedAt = normalizeTimestamp(item.updatedAt, createdAt)
    const deleted = item.deleted === true ? true : undefined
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
    const occ: Occurrence = {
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
    if (typeof item.translation === 'string') {
      occ.translation = item.translation
    }
    if (Array.isArray(item.senses)) {
      occ.senses = item.senses as Occurrence['senses']
    }
    if (deleted) {
      occ.deleted = true
      occ.deletedAt = normalizeTimestamp(
        item.deletedAt,
        Math.max(fallbackTs, updatedAt)
      )
    }
    result.push(occ)
  }
  return result
}

function normalizeCardState(raw: unknown, fallbackTs: number): CardState {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.fsrs)) {
    return createInitialCardState(fallbackTs)
  }
  const base = createInitialCardState(fallbackTs)
  const fsrs = raw.fsrs
  const updatedAt = normalizeTimestamp(raw.updatedAt, fallbackTs)
  const serializedFsrs: CardState['fsrs'] = {
    due: normalizeTimestamp(fsrs.due, base.fsrs.due),
    stability: normalizeFiniteNumber(fsrs.stability, base.fsrs.stability),
    difficulty: normalizeFiniteNumber(fsrs.difficulty, base.fsrs.difficulty),
    elapsed_days: normalizeFiniteNumber(
      fsrs.elapsed_days,
      base.fsrs.elapsed_days
    ),
    scheduled_days: normalizeFiniteNumber(
      fsrs.scheduled_days,
      base.fsrs.scheduled_days
    ),
    reps: normalizeFiniteNumber(fsrs.reps, base.fsrs.reps),
    lapses: normalizeFiniteNumber(fsrs.lapses, base.fsrs.lapses),
    state: normalizeFiniteNumber(fsrs.state, base.fsrs.state)
  }
  if (fsrs.last_review !== undefined) {
    serializedFsrs.last_review = normalizeTimestamp(fsrs.last_review, fallbackTs)
  }
  return {
    stage: raw.stage === 'spelling' ? 'spelling' : 'recognition',
    streak: normalizeFiniteNumber(raw.streak, 0),
    fsrs: serializedFsrs,
    updatedAt
  }
}

export function parseRemoteWordbookIndex(
  parsed: unknown,
  path: string,
  now: number
): WordbookMeta[] {
  if (!isPlainRecord(parsed) || !Array.isArray(parsed.wordbooks)) {
    throw new Error(`远端文件 ${path} 格式错误：缺少 wordbooks 数组。`)
  }
  const result: WordbookMeta[] = []
  for (let i = 0; i < parsed.wordbooks.length; i++) {
    const item = parsed.wordbooks[i]
    if (!isPlainRecord(item)) {
      throw new Error(`远端文件 ${path} 第 ${i + 1} 个单词本格式无效。`)
    }
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!id || !name) {
      throw new Error(
        `远端文件 ${path} 第 ${i + 1} 个单词本缺少有效的 id 或 name。`
      )
    }
    const createdAt = normalizeTimestamp(item.createdAt, now)
    const updatedAt = normalizeTimestamp(item.updatedAt, createdAt)
    const wb: WordbookMeta = {
      id,
      name,
      kind: item.kind === 'external' ? 'external' : 'manual',
      createdAt,
      updatedAt
    }
    if (typeof item.description === 'string' && item.description.trim()) {
      wb.description = item.description.trim()
    }
    if (item.lang === 'yue' || item.lang === 'en') {
      wb.lang = item.lang
    }
    if (item.deleted === true) {
      wb.deleted = true
      wb.deletedAt = normalizeTimestamp(
        item.deletedAt,
        Math.max(now, updatedAt)
      )
    }
    result.push(wb)
  }
  return result
}

export function parseRemoteWordbookData(
  parsed: unknown,
  path: string,
  fileWordbookId: string,
  now: number
): WordbookDataFile {
  if (!isPlainRecord(parsed) || !Array.isArray(parsed.entries)) {
    throw new Error(`远端文件 ${path} 格式错误：缺少 entries 数组。`)
  }
  const wordbookId =
    typeof parsed.wordbookId === 'string' && parsed.wordbookId.trim()
      ? parsed.wordbookId.trim()
      : fileWordbookId
  const entries: Entry[] = []
  for (let i = 0; i < parsed.entries.length; i++) {
    const item = parsed.entries[i]
    if (!isPlainRecord(item)) {
      throw new Error(`远端文件 ${path} 第 ${i + 1} 条词条格式无效。`)
    }
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const key = typeof item.key === 'string' ? item.key.trim() : ''
    if (!id || !key) {
      throw new Error(
        `远端文件 ${path} 第 ${i + 1} 条词条缺少有效的 id 或 key。`
      )
    }
    const entryWordbookId =
      typeof item.wordbookId === 'string' && item.wordbookId.trim()
        ? item.wordbookId.trim()
        : wordbookId
    const createdAt = normalizeTimestamp(item.createdAt, now)
    const metaUpdatedAt = normalizeTimestamp(item.metaUpdatedAt, createdAt)
    const dict = isPlainRecord(item.dict)
      ? (item.dict as unknown as Entry['dict'])
      : undefined
    const status: EntryStatus =
      item.status === 'ok' ||
      item.status === 'pending' ||
      item.status === 'notfound'
        ? item.status
        : dict
          ? 'ok'
          : 'pending'
    const query =
      typeof item.query === 'string' && item.query.trim() ? item.query : key
    const entry: Entry = {
      id,
      wordbookId: entryWordbookId,
      ...(item.lang === 'yue' || item.lang === 'en' ? { lang: item.lang } : {}),
      key,
      status,
      query,
      ...(dict ? { dict } : {}),
      metaUpdatedAt,
      occurrences: normalizeOccurrences(item.occurrences, createdAt),
      card: normalizeCardState(item.card, createdAt),
      createdAt
    }
    if (item.deleted === true) {
      entry.deleted = true
      entry.deletedAt = normalizeTimestamp(
        item.deletedAt,
        Math.max(now, metaUpdatedAt)
      )
    }
    entries.push(entry)
  }
  return { wordbookId, entries }
}

type StatusListener = (status: SyncStatusInfo) => void
type DataChangedListener = () => void

class SyncEngine {
  private status: SyncStatusInfo = {
    kind: 'unconfigured',
    pendingCount: 0,
    lastSyncAt: 0
  }
  private statusListeners = new Set<StatusListener>()
  private dataListeners = new Set<DataChangedListener>()
  private debounceTimer: number | null = null
  private retryTimer: number | null = null
  private retryAttempt = 0
  private inFlight: Promise<void> | null = null
  private started = false

  getStatus(): SyncStatusInfo {
    return this.status
  }

  onStatusChange(fn: StatusListener): () => void {
    this.statusListeners.add(fn)
    fn(this.status)
    return () => this.statusListeners.delete(fn)
  }

  onRemoteDataApplied(fn: DataChangedListener): () => void {
    this.dataListeners.add(fn)
    return () => this.dataListeners.delete(fn)
  }

  private setStatus(next: SyncStatusInfo): void {
    this.status = next
    for (const fn of this.statusListeners) {
      fn(next)
    }
  }

  private notifyDataChanged(): void {
    for (const fn of this.dataListeners) {
      fn()
    }
  }

  async refreshStatus(): Promise<void> {
    const [local, outbox] = await Promise.all([getDeviceLocal(), getOutboxPaths()])
    const lastSyncAt = Math.max(local.lastPullAt, local.lastPushAt)
    if (!isConfigured(local)) {
      this.setStatus({
        kind: 'unconfigured',
        pendingCount: outbox.length,
        lastSyncAt
      })
      return
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.setStatus({
        kind: 'offline',
        pendingCount: outbox.length,
        lastSyncAt
      })
      return
    }
    if (this.status.kind === 'error') {
      this.setStatus({
        ...this.status,
        pendingCount: outbox.length,
        lastSyncAt
      })
      return
    }
    this.setStatus({
      kind: outbox.length > 0 ? 'pending' : 'synced',
      pendingCount: outbox.length,
      lastSyncAt
    })
  }

  start(): void {
    if (this.started) return
    this.started = true

    onLocalMutation(() => {
      void this.scheduleDebouncedPush()
    })

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.clearDebounce()
          void this.pushIfNeeded()
        } else if (document.visibilityState === 'visible') {
          void this.pullIfStale()
        }
      })
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.clearRetryTimer()
        this.retryAttempt = 0
        void this.syncNow()
      })
      window.addEventListener('offline', () => {
        void this.refreshStatus()
      })
    }

    // Pull once on open
    void this.syncNow()
  }

  private clearDebounce(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private async scheduleDebouncedPush(): Promise<void> {
    await this.refreshStatus()
    const local = await getDeviceLocal()
    if (!isConfigured(local)) return
    this.clearDebounce()
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null
      void this.pushIfNeeded()
    }, PUSH_DEBOUNCE_MS)
  }

  private scheduleNetworkRetry(): void {
    this.clearRetryTimer()
    const delay =
      RETRY_BACKOFF_MS[Math.min(this.retryAttempt, RETRY_BACKOFF_MS.length - 1)]
    this.retryAttempt++
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null
      void this.syncNow()
    }, delay)
  }

  async pullIfStale(): Promise<void> {
    const local = await getDeviceLocal()
    if (!isConfigured(local)) return
    if (Date.now() - local.lastPullAt > VISIBILITY_PULL_INTERVAL_MS) {
      await this.syncNow()
    }
  }

  async pushIfNeeded(): Promise<void> {
    const outbox = await getOutboxPaths()
    if (outbox.length === 0) return
    await this.syncNow()
  }

  async syncNow(): Promise<void> {
    if (this.inFlight) {
      return this.inFlight
    }
    this.inFlight = (async () => {
      let hasPending: boolean
      try {
        hasPending = await this.runSyncCycle()
      } finally {
        this.inFlight = null
      }
      if (hasPending && this.debounceTimer === null) {
        await this.scheduleDebouncedPush()
      }
    })()
    return this.inFlight
  }

  private async runSyncCycle(): Promise<boolean> {
    const local = await getDeviceLocal()
    const outboxBefore = await getOutboxPaths()
    if (!isConfigured(local)) {
      this.setStatus({
        kind: 'unconfigured',
        pendingCount: outboxBefore.length,
        lastSyncAt: Math.max(local.lastPullAt, local.lastPushAt)
      })
      return false
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.setStatus({
        kind: 'offline',
        pendingCount: outboxBefore.length,
        lastSyncAt: Math.max(local.lastPullAt, local.lastPushAt)
      })
      return false
    }

    this.setStatus({
      kind: 'syncing',
      pendingCount: outboxBefore.length,
      lastSyncAt: Math.max(local.lastPullAt, local.lastPushAt)
    })

    const cfg: GitHubConfig = {
      owner: local.github.owner.trim(),
      repo: local.github.repo.trim(),
      token: local.github.token.trim(),
      branch: local.github.branch || 'main'
    }

    try {
      await testGitHubConnection(cfg.owner, cfg.repo, cfg.token)
      await this.pullAndPushWithRetry(cfg)
      this.retryAttempt = 0
      this.clearRetryTimer()
      const updatedLocal = await getDeviceLocal()
      const remainingOutbox = await getOutboxPaths()
      this.setStatus({
        kind: remainingOutbox.length > 0 ? 'pending' : 'synced',
        pendingCount: remainingOutbox.length,
        lastSyncAt: Math.max(updatedLocal.lastPullAt, updatedLocal.lastPushAt)
      })
      return remainingOutbox.length > 0
    } catch (err) {
      const latestOutbox = await getOutboxPaths()
      const latestLocal = await getDeviceLocal()
      const lastSyncAt = Math.max(latestLocal.lastPullAt, latestLocal.lastPushAt)
      this.clearDebounce()
      if (err instanceof GitHubApiError) {
        if (err.kind === 'network') {
          this.scheduleNetworkRetry()
          this.setStatus({
            kind:
              typeof navigator !== 'undefined' && !navigator.onLine
                ? 'offline'
                : 'error',
            pendingCount: latestOutbox.length,
            lastSyncAt,
            errorMessage: err.message
          })
          return false
        }
        // auth / notfound / other -> stop sync and report clearly
        this.clearRetryTimer()
        this.setStatus({
          kind: 'error',
          pendingCount: latestOutbox.length,
          lastSyncAt,
          errorMessage: err.message
        })
        return false
      }
      this.setStatus({
        kind: 'error',
        pendingCount: latestOutbox.length,
        lastSyncAt,
        errorMessage: err instanceof Error ? err.message : '同步时发生未知错误。'
      })
      return false
    }
  }

  private async pullAndPushWithRetry(cfg: GitHubConfig): Promise<void> {
    for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
      let local = await getDeviceLocal()

      if ((local.syncSchemaVersion ?? 0) < CURRENT_SYNC_SCHEMA_VERSION) {
        const allWbs = await getAllWordbooks(true)
        const autoSet = new Set(local.autoWordbookIds ?? [])
        const lastSyncAt = Math.max(local.lastPullAt, local.lastPushAt)
        local = await updateDeviceLocal((current) => {
          if (
            current.syncedWordbookIds === undefined &&
            Boolean(current.syncedShas[PATH_WORDBOOK_INDEX]) &&
            lastSyncAt > 0
          ) {
            current.syncedWordbookIds = allWbs
              .filter(
                (wb) =>
                  !wb.deleted &&
                  !autoSet.has(wb.id) &&
                  (wordbookFilePath(wb.id) in current.syncedShas ||
                    wb.createdAt <= lastSyncAt)
              )
              .map((wb) => wb.id)
          }
          if (current.lastPullAt > 0) {
            for (const p of Object.keys(current.syncedShas)) {
              if (isBuiltinManagedPath(p)) {
                delete current.syncedShas[p]
              }
            }
          }
          current.syncSchemaVersion = CURRENT_SYNC_SCHEMA_VERSION
        })
      }

      let head = await getBranchHead(cfg)

      // Handle empty repository initialization
      if (head.emptyRepo) {
        const initialOutbox = await getOutboxPaths()
        const wbs = await getAllWordbooks(false)
        const extraInitPaths: string[] = []
        for (const ext of syncFileExtensions.values()) {
          if (ext.getInitialPaths) {
            const extPaths = await ext.getInitialPaths()
            for (const p of extPaths) {
              if (p && !isBuiltinManagedPath(p)) {
                extraInitPaths.push(p)
              }
            }
          }
        }
        const allPaths = Array.from(
          new Set([
            PATH_SETTINGS,
            PATH_USAGE,
            ...wbs.map((wb) => wordbookFilePath(wb.id)),
            ...extraInitPaths
          ])
        )
        const alreadyPending = new Set(initialOutbox.map((item) => item.path))
        // Keep the initial batch queued if the index succeeds but the batch fails.
        await enqueueOutbox(allPaths.filter((path) => !alreadyPending.has(path)))
        const initIndex: WordbookIndexFile = { wordbooks: wbs }
        const shortId = local.deviceId.slice(0, 8)
        const initRes = await initializeEmptyRepo(
          cfg,
          prettyJson(initIndex),
          shortId
        )
        local = await updateDeviceLocal((current) => {
          current.syncedShas[PATH_WORDBOOK_INDEX] = initRes.blobSha
          current.syncedWordbookIds = wbs.map((wb) => wb.id)
          current.autoWordbookIds = []
          current.lastPushAt = Date.now()
        })
        const indexIds = initialOutbox
          .filter((item) => item.path === PATH_WORDBOOK_INDEX)
          .map((item) => item.id)
        await clearOutboxIds(indexIds)

        const headAfterInit = await getBranchHead(cfg)
        if (headAfterInit.emptyRepo) {
          throw new GitHubApiError(500, 'other', '初始化空仓库后仍无法读取分支。')
        }
        const treeAfterInit = await getRecursiveTree(cfg, headAfterInit.commitSha)
        const batchPaths = new Set(allPaths)
        const batchOutbox = await getOutboxPaths()
        const batchIds = batchOutbox
          .filter((item) => batchPaths.has(item.path))
          .map((item) => item.id)
        await this.pushPaths(
          cfg,
          local,
          headAfterInit.commitSha,
          treeAfterInit.treeSha,
          treeAfterInit.blobShas,
          allPaths,
          batchIds
        )
        return
      }

      // 1. Pull changed remote files sorted by priority
      const tree = await getRecursiveTree(cfg, head.commitSha)
      const changedRemotePaths = Object.entries(tree.blobShas)
        .filter(([path, sha]) => isManagedPath(path) && local.syncedShas[path] !== sha)
        .map(([path]) => path)
        .sort(
          (a, b) =>
            getPathPullPriority(a) - getPathPullPriority(b) || a.localeCompare(b)
        )

      let dataChanged = false
      if (changedRemotePaths.length > 0) {
        await this.pullChangedFiles(
          cfg,
          changedRemotePaths,
          tree.blobShas,
          head.commitSha
        )
        dataChanged = true
      }

      // 1b. Detect managed files previously synced that were removed from remote tree
      local = await getDeviceLocal()
      const deletedRemotePaths = Object.keys(local.syncedShas)
        .filter((path) => isManagedPath(path) && !(path in tree.blobShas))
        .sort(
          (a, b) =>
            getPathPullPriority(a) - getPathPullPriority(b) || a.localeCompare(b)
        )

      if (deletedRemotePaths.length > 0) {
        const delNow = Date.now()
        const db = await getDB()
        for (const path of deletedRemotePaths) {
          if (
            path.startsWith('wordbooks/') &&
            path.endsWith('.json') &&
            path !== PATH_WORDBOOK_INDEX
          ) {
            const wbId = path.slice('wordbooks/'.length, -'.json'.length)
            const wb = await db.get('wordbooks', wbId)
            if (!wb || wb.deleted) {
              const wbEntries = await getEntriesByWordbook(wbId, false)
              if (wbEntries.length > 0) {
                const entryTx = db.transaction('entries', 'readwrite')
                for (const entry of wbEntries) {
                  const maxOccTs = entry.occurrences.reduce(
                    (m, o) => Math.max(m, o.updatedAt, o.deletedAt ?? 0, o.createdAt),
                    0
                  )
                  await entryTx.store.put({
                    ...entry,
                    deleted: true,
                    deletedAt: Math.max(
                      wb?.deletedAt ?? delNow,
                      delNow,
                      entry.metaUpdatedAt + 1,
                      entry.card.updatedAt + 1,
                      maxOccTs + 1
                    )
                  })
                }
                await entryTx.done
              }
            }
          } else {
            const ext = findSyncExtension(path)
            if (ext?.onRemoteDelete) {
              await ext.onRemoteDelete(path, delNow)
            }
          }
        }
        local = await updateDeviceLocal((current) => {
          for (const path of deletedRemotePaths) {
            delete current.syncedShas[path]
          }
        })
        dataChanged = true
      }

      local = await updateDeviceLocal((current) => {
        current.lastPullAt = Date.now()
      })
      if (dataChanged) {
        this.notifyDataChanged()
      }

      // 2. Push pending outbox paths in a single batch commit
      const outbox = await getOutboxPaths()
      if (outbox.length === 0) {
        return
      }
      const uniquePaths = Array.from(new Set(outbox.map((o) => o.path)))
      const outboxIds = outbox.map((o) => o.id)

      try {
        await this.pushPaths(
          cfg,
          local,
          head.commitSha,
          tree.treeSha,
          tree.blobShas,
          uniquePaths,
          outboxIds
        )
        return
      } catch (err) {
        if (err instanceof GitHubApiError && err.kind === 'conflict') {
          // 422 non-fast-forward: retry pull -> merge -> push up to 3 times
          if (attempt === MAX_CONFLICT_RETRIES - 1) {
            throw new GitHubApiError(
              422,
              'conflict',
              '连续多次遇到远端更新冲突，请点击「立即同步」重试。'
            )
          }
          continue
        }
        throw err
      }
    }
  }

  private async pullChangedFiles(
    cfg: GitHubConfig,
    paths: string[],
    remoteShas: Record<string, string>,
    commitSha?: string
  ): Promise<void> {
    const db = await getDB()
    const now = Date.now()

    for (const path of paths) {
      const rawText = await getRawFileContent(cfg, path, commitSha)
      let parsed: unknown
      try {
        parsed = JSON.parse(rawText)
      } catch (err) {
        throw new Error(
          `远端文件 ${path} JSON 格式错误：${err instanceof Error ? err.message : '无法解析'}`
        )
      }

      if (path === PATH_WORDBOOK_INDEX) {
        const remoteWordbooks = parseRemoteWordbookIndex(parsed, path, now)
        const local = await getDeviceLocal()
        const localWbs = await getAllWordbooks(true)
        const autoSet = new Set(local.autoWordbookIds ?? [])
        const discardedAutoIds = new Set<string>()
        let localNonAuto = localWbs

        if (autoSet.size > 0) {
          const allLocalEntries = await getAllEntries(true)
          const wbIdsWithEntries = new Set(
            allLocalEntries.map((e) => e.wordbookId)
          )
          localNonAuto = localWbs.filter((wb) => {
            if (
              autoSet.has(wb.id) &&
              !wb.deleted &&
              !wbIdsWithEntries.has(wb.id)
            ) {
              discardedAutoIds.add(wb.id)
              return false
            }
            return true
          })
        }

        const remoteIdSet = new Set(remoteWordbooks.map((wb) => wb.id))
        const lastSyncAt = Math.max(local.lastPullAt, local.lastPushAt)
        let prevSyncedIds: Set<string>
        if (local.syncedWordbookIds !== undefined) {
          prevSyncedIds = new Set(local.syncedWordbookIds)
        } else if (PATH_WORDBOOK_INDEX in local.syncedShas) {
          prevSyncedIds = new Set(
            localNonAuto
              .filter(
                (wb) =>
                  wordbookFilePath(wb.id) in local.syncedShas ||
                  (lastSyncAt > 0 && wb.createdAt <= lastSyncAt)
              )
              .map((wb) => wb.id)
          )
        } else {
          prevSyncedIds = new Set()
        }

        const remotelyRemovedIds = new Set<string>()
        const localForMerge = localNonAuto.filter((wb) => {
          if (
            !remoteIdSet.has(wb.id) &&
            (prevSyncedIds.has(wb.id) || wb.deleted)
          ) {
            remotelyRemovedIds.add(wb.id)
            return false
          }
          return true
        })

        const merged = mergeWordbooks(localForMerge, remoteWordbooks, now)
        const wbsToStore = merged.filter(
          (wb) => !wb.deleted || remoteIdSet.has(wb.id)
        )
        const tx = db.transaction('wordbooks', 'readwrite')
        await tx.store.clear()
        for (const wb of wbsToStore) {
          await tx.store.put(wb)
        }
        await tx.done

        const deletedWbIds = new Set<string>(remotelyRemovedIds)
        const deletedWbsMap = new Map<string, number>()
        for (const wb of merged) {
          if (wb.deleted) {
            deletedWbIds.add(wb.id)
            deletedWbsMap.set(wb.id, wb.deletedAt ?? now)
          }
        }
        if (deletedWbIds.size > 0) {
          const entryTx = db.transaction('entries', 'readwrite')
          for (const wbId of deletedWbIds) {
            const wbEntries = await entryTx.store
              .index('wordbookId')
              .getAll(wbId)
            const wbDelAt = deletedWbsMap.get(wbId) ?? now
            for (const entry of wbEntries) {
              if (!entry.deleted) {
                const maxOccTs = entry.occurrences.reduce(
                  (m, o) =>
                    Math.max(m, o.updatedAt, o.deletedAt ?? 0, o.createdAt),
                  0
                )
                await entryTx.store.put({
                  ...entry,
                  deleted: true,
                  deletedAt: Math.max(
                    wbDelAt,
                    now,
                    entry.metaUpdatedAt + 1,
                    entry.card.updatedAt + 1,
                    maxOccTs + 1
                  )
                })
              }
            }
          }
          await entryTx.done
        }

        const nextSyncedIds = remoteWordbooks
          .filter((wb) => !wb.deleted)
          .map((wb) => wb.id)
        await updateDeviceLocal((current) => {
          current.syncedWordbookIds = nextSyncedIds
          if (discardedAutoIds.size > 0 && current.autoWordbookIds) {
            current.autoWordbookIds = current.autoWordbookIds.filter(
              (id) => !discardedAutoIds.has(id)
            )
          }
        })
      } else if (path === PATH_SETTINGS) {
        const remoteSettings = parsed as SyncedSettings
        const localSettings = await getSyncedSettings()
        const merged = mergeSettings(localSettings, remoteSettings)
        await db.put('settings', merged, 'synced')
      } else if (path === PATH_USAGE) {
        const remoteUsage = parsed as UsageFile
        if (Array.isArray(remoteUsage.days)) {
          const tx = db.transaction('usage', 'readwrite')
          const localUsage = await tx.store.getAll()
          const merged = mergeUsage(localUsage, remoteUsage.days, now)
          await tx.store.clear()
          for (const u of merged) {
            await tx.store.put(u)
          }
          await tx.done
        }
      } else if (path.startsWith('wordbooks/') && path.endsWith('.json')) {
        const fileWbId = path.slice('wordbooks/'.length, -'.json'.length)
        const remoteWbFile = parseRemoteWordbookData(parsed, path, fileWbId, now)
        const wb = await db.get('wordbooks', remoteWbFile.wordbookId)
        if (wb && !wb.deleted) {
          const localEntries = await getEntriesByWordbook(
            remoteWbFile.wordbookId,
            true
          )
          const merged = mergeEntries(localEntries, remoteWbFile.entries, now)
          const tx = db.transaction('entries', 'readwrite')
          // Remove stale entries for this wordbookId that expired tombstone cleanup
          for (const old of localEntries) {
            await tx.store.delete(old.id)
          }
          for (const entry of merged) {
            await tx.store.put(entry)
          }
          await tx.done
        }
      } else {
        const ext = findSyncExtension(path)
        if (ext) {
          await ext.pullAndMerge(path, parsed, now)
        }
      }

      await updateDeviceLocal((current) => {
        current.syncedShas[path] = remoteShas[path]
      })
    }
  }

  private async pushPaths(
    cfg: GitHubConfig,
    local: DeviceLocal,
    parentCommitSha: string,
    baseTreeSha: string,
    remoteShas: Record<string, string>,
    paths: string[],
    outboxIdsToClear: number[]
  ): Promise<void> {
    const changes: FileCommitChange[] = []
    const summaryLabels: string[] = []
    const allWordbooks = await getAllWordbooks(true)
    const autoSet = new Set(local.autoWordbookIds ?? [])
    const activeSyncableWordbooks = allWordbooks.filter(
      (w) => !w.deleted && !autoSet.has(w.id)
    )
    const pushedDeletedIds = allWordbooks
      .filter((w) => w.deleted)
      .map((w) => w.id)
    const wbMap = new Map(allWordbooks.map((w) => [w.id, w]))

    for (const path of paths) {
      if (path === PATH_WORDBOOK_INDEX) {
        const payload: WordbookIndexFile = {
          wordbooks: activeSyncableWordbooks
        }
        changes.push({ path, content: prettyJson(payload) })
        summaryLabels.push('index')
      } else if (path === PATH_SETTINGS) {
        const settings = await getSyncedSettings()
        changes.push({ path, content: prettyJson(settings) })
        summaryLabels.push('settings')
      } else if (path === PATH_USAGE) {
        const usage = await getAllUsage()
        const merged = mergeUsage(usage, [], Date.now())
        const payload: UsageFile = { days: merged }
        changes.push({ path, content: prettyJson(payload) })
        summaryLabels.push('usage')
      } else if (path.startsWith('wordbooks/') && path.endsWith('.json')) {
        const wbId = path.slice('wordbooks/'.length, -'.json'.length)
        if (autoSet.has(wbId)) {
          continue
        }
        const wb = wbMap.get(wbId)
        if (!wb || wb.deleted) {
          // Delete wordbook JSON file on remote if it exists
          if (remoteShas[path]) {
            changes.push({ path, content: null })
            summaryLabels.push(`delete-${wbId.slice(0, 6)}`)
          }
        } else {
          const rawEntries = await getEntriesByWordbook(wbId, true)
          const entries = mergeEntries(rawEntries, [], Date.now())
          const payload: WordbookDataFile = { wordbookId: wbId, entries }
          changes.push({ path, content: prettyJson(payload) })
          summaryLabels.push(`wordbook-${wbId.slice(0, 6)}`)
        }
      } else {
        const ext = findSyncExtension(path)
        if (ext) {
          const res = await ext.serializeForPush(path, {
            remoteExists: Boolean(remoteShas[path]),
            now: Date.now()
          })
          if (res && res.content !== undefined) {
            if (res.content === null) {
              if (remoteShas[path]) {
                changes.push({ path, content: null })
                summaryLabels.push(res.summaryLabel || `delete-${ext.id}`)
              }
            } else {
              changes.push({ path, content: res.content })
              summaryLabels.push(res.summaryLabel || ext.id)
            }
          }
        }
      }
    }

    if (changes.length === 0) {
      await clearOutboxIds(outboxIdsToClear)
      return
    }

    const shortId = local.deviceId.slice(0, 8)
    const message = `sync: ${summaryLabels.join(', ')} (device ${shortId})`
    const commitRes = await commitFilesBatch(
      cfg,
      parentCommitSha,
      baseTreeSha,
      changes,
      message
    )

    const pushedIndex = paths.includes(PATH_WORDBOOK_INDEX)
    await updateDeviceLocal((current) => {
      for (const [path, sha] of Object.entries(commitRes.newBlobShas)) {
        if (sha === null) {
          delete current.syncedShas[path]
        } else {
          current.syncedShas[path] = sha
        }
      }
      if (pushedIndex) {
        current.syncedWordbookIds = activeSyncableWordbooks.map((w) => w.id)
      }
      current.lastPushAt = Date.now()
    })
    if (pushedIndex && pushedDeletedIds.length > 0) {
      const db = await getDB()
      const tx = db.transaction('wordbooks', 'readwrite')
      for (const id of pushedDeletedIds) {
        const currentWb = await tx.store.get(id)
        if (currentWb?.deleted) {
          await tx.store.delete(id)
        }
      }
      await tx.done
    }
    await clearOutboxIds(outboxIdsToClear)
  }
}

export const syncEngine = new SyncEngine()
