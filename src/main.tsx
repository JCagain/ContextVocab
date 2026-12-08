import { render } from 'preact'
import { registerSW } from 'virtual:pwa-register'
import './styles.css'
import { runPendingBackfill } from './dict/backfill'
import { applyDocumentLocale, detectInitialUiLang, getMessages } from './i18n'
import {
  classifyStorageError,
  setStorageFatalListener,
  StorageUnavailableError,
  verifyStorageReady
} from './storage/db'
import { syncEngine } from './sync/engine'
import { App } from './ui/App'
import { initRouter } from './ui/router'
import {
  fatalStorageErrorSignal,
  pwaUpdateAvailableSignal,
  refreshAppState,
  showToast,
  syncStatusSignal
} from './ui/state'

applyDocumentLocale(detectInitialUiLang())

let applyPwaUpdate = () => {
  window.location.reload()
}

if ('serviceWorker' in navigator) {
  const updateSW = registerSW({
    onNeedRefresh() {
      pwaUpdateAvailableSignal.value = true
    }
  })
  applyPwaUpdate = () => {
    void updateSW(true)
  }
}

setStorageFatalListener((err) => {
  fatalStorageErrorSignal.value = err
})

initRouter()

const root = document.getElementById('app')
if (root) {
  render(<App onApplyPwaUpdate={() => applyPwaUpdate()} />, root)
}

async function bootstrap(): Promise<void> {
  try {
    await verifyStorageReady()

    // Request persistent storage on startup
    if (navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {
        // Ignore browser rejection silently
      })
    }

    await refreshAppState(true)

    syncEngine.onStatusChange((st) => {
      syncStatusSignal.value = st
    })

    syncEngine.onRemoteDataApplied(() => {
      void refreshAppState()
    })

    syncEngine.start()

    // Auto-backfill pending entries on startup and when returning online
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
    window.addEventListener('online', triggerBackfill)
  } catch (err) {
    const classified =
      classifyStorageError(err) ??
      new StorageUnavailableError('unavailable', getMessages().initStorageFail)
    fatalStorageErrorSignal.value = classified
  }
}

void bootstrap()
