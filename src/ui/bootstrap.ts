import { runPendingBackfill } from '../dict/backfill'
import { setWordshkDictBaseUrl } from '../dict/wordshk'
import { getMessages } from '../i18n'
import {
  classifyStorageError,
  setStorageFatalListener,
  StorageUnavailableError,
  verifyStorageReady
} from '../storage/db'
import { repairLocalData } from '../storage/repo'
import { syncEngine } from '../sync/engine'
import { configureVocabUI, type VocabUIConfig } from './config'
import { setCustomNavigate, type Route } from './router'
import {
  fatalStorageErrorSignal,
  refreshAppState,
  showToast,
  syncStatusSignal
} from './state'

export interface BootstrapVocabOptions {
  ensureDefaultWordbook?: boolean
  startSync?: boolean
  autoBackfill?: boolean
  dictBaseUrl?: string
  customNavigate?: (vocabPath: string, route: Route) => void
  ui?: VocabUIConfig
}

let syncListenersBound = false
let backfillOnlineBound = false

export async function bootstrapVocab(
  options?: BootstrapVocabOptions
): Promise<void> {
  if (options?.dictBaseUrl !== undefined) {
    setWordshkDictBaseUrl(options.dictBaseUrl)
  }
  if (options?.customNavigate !== undefined) {
    setCustomNavigate(options.customNavigate)
  }
  if (options?.ui !== undefined) {
    configureVocabUI(options.ui)
  }

  setStorageFatalListener((err) => {
    fatalStorageErrorSignal.value = err
  })

  try {
    await verifyStorageReady()

    await repairLocalData()

    // Request persistent storage on startup
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {
        // Ignore browser rejection silently
      })
    }

    await refreshAppState(options?.ensureDefaultWordbook ?? true)

    if (!syncListenersBound) {
      syncListenersBound = true
      syncEngine.onStatusChange((st) => {
        syncStatusSignal.value = st
      })

      syncEngine.onRemoteDataApplied(() => {
        void refreshAppState().catch((err) => {
          console.error('refreshAppState failed', err)
          showToast(err instanceof Error ? err.message : getMessages().initStorageFail)
        })
      })
    }

    await syncEngine.refreshStatus()
    if (options?.startSync !== false) {
      syncEngine.start()
    }

    if (options?.autoBackfill !== false) {
      const triggerBackfill = () => {
        void runPendingBackfill().then((res) => {
          if (res.processed > 0) {
            void refreshAppState()
          }
          if (res.quotaWarning) {
            showToast(getMessages().quotaToastWarning, 4000)
          }
        })
      }

      triggerBackfill()
      if (typeof window !== 'undefined' && !backfillOnlineBound) {
        backfillOnlineBound = true
        window.addEventListener('online', triggerBackfill)
      }
    }
  } catch (err) {
    const classified =
      classifyStorageError(err) ??
      new StorageUnavailableError('unavailable', getMessages().initStorageFail)
    fatalStorageErrorSignal.value = classified
  }
}
