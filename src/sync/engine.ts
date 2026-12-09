import {
  mergeEntries,
  mergeSettings,
  mergeUsage,
  mergeWordbooks
} from '../core/merge'
import type {
  DeviceLocal,
  SyncStatusInfo,
  SyncedSettings,
  UsageFile,
  WordbookDataFile,
  WordbookIndexFile
} from '../core/types'
import { getDB } from '../storage/db'
import {
  clearOutboxIds,
  enqueueOutbox,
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
      let head = await getBranchHead(cfg)

      // Handle empty repository initialization
      if (head.emptyRepo) {
        const initialOutbox = await getOutboxPaths()
        const wbs = await getAllWordbooks(true)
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
            ...wbs.filter((wb) => !wb.deleted).map((wb) => wordbookFilePath(wb.id)),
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
        await this.pullChangedFiles(cfg, changedRemotePaths, tree.blobShas)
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
    remoteShas: Record<string, string>
  ): Promise<void> {
    const db = await getDB()
    const now = Date.now()

    for (const path of paths) {
      const rawText = await getRawFileContent(cfg, path)
      let parsed: unknown
      try {
        parsed = JSON.parse(rawText)
      } catch {
        continue
      }

      if (path === PATH_WORDBOOK_INDEX) {
        const remoteFile = parsed as WordbookIndexFile
        if (Array.isArray(remoteFile.wordbooks)) {
          const localWbs = await getAllWordbooks(true)
          const merged = mergeWordbooks(localWbs, remoteFile.wordbooks, now)
          const tx = db.transaction('wordbooks', 'readwrite')
          await tx.store.clear()
          for (const wb of merged) {
            await tx.store.put(wb)
          }
          await tx.done

          const deletedWbs = merged.filter((wb) => wb.deleted)
          if (deletedWbs.length > 0) {
            const entryTx = db.transaction('entries', 'readwrite')
            for (const wb of deletedWbs) {
              const wbEntries = await entryTx.store
                .index('wordbookId')
                .getAll(wb.id)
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
                      wb.deletedAt ?? now,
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
        }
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
        const remoteWbFile = parsed as WordbookDataFile
        if (
          typeof remoteWbFile.wordbookId === 'string' &&
          Array.isArray(remoteWbFile.entries)
        ) {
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
    const wbMap = new Map(allWordbooks.map((w) => [w.id, w]))

    for (const path of paths) {
      if (path === PATH_WORDBOOK_INDEX) {
        const payload: WordbookIndexFile = { wordbooks: allWordbooks }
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
        const wb = wbMap.get(wbId)
        if (!wb || wb.deleted) {
          // Delete wordbook JSON file on remote if it exists
          if (remoteShas[path]) {
            changes.push({ path, content: null })
            summaryLabels.push(`delete-${wbId.slice(0, 6)}`)
          }
        } else {
          const entries = await getEntriesByWordbook(wbId, true)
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

    await updateDeviceLocal((current) => {
      for (const [path, sha] of Object.entries(commitRes.newBlobShas)) {
        if (sha === null) {
          delete current.syncedShas[path]
        } else {
          current.syncedShas[path] = sha
        }
      }
      current.lastPushAt = Date.now()
    })
    await clearOutboxIds(outboxIdsToClear)
  }
}

export const syncEngine = new SyncEngine()
