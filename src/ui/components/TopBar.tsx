import { setUiLang, useI18n } from '../../i18n'
import { syncEngine } from '../../sync/engine'
import { vocabUIConfigSignal } from '../config'
import { currentRoute, navigate } from '../router'
import { pwaUpdateAvailableSignal, syncStatusSignal } from '../state'

interface TopBarProps {
  onApplyPwaUpdate: () => void
}

export function TopBar({ onApplyPwaUpdate }: TopBarProps) {
  const { lang, m } = useI18n()
  const route = currentRoute.value
  const status = syncStatusSignal.value

  const syncLabel = (() => {
    switch (status.kind) {
      case 'unconfigured':
        return { text: m.syncUnconfigured, className: 'sync-badge' }
      case 'synced':
        return { text: m.syncSynced, className: 'sync-badge synced' }
      case 'syncing':
        return { text: m.syncSyncing, className: 'sync-badge syncing' }
      case 'pending':
        return {
          text: status.lastSyncAt === 0 && status.pendingCount === 0
            ? m.syncAwaitingFirst
            : m.syncPending(status.pendingCount),
          className: 'sync-badge pending'
        }
      case 'offline':
        return { text: m.syncOffline, className: 'sync-badge offline' }
      case 'error':
        return { text: m.syncError, className: 'sync-badge error' }
    }
  })()

  return (
    <>
      {pwaUpdateAvailableSignal.value && (
        <div
          class="update-banner"
          role="button"
          tabIndex={0}
          onClick={onApplyPwaUpdate}
        >
          {m.pwaUpdateBanner}
        </div>
      )}
      <header class="topbar">
        <div class="topbar-inner">
          <nav class="topbar-nav" aria-label={m.navMainAria}>
            <a
              href="#/"
              class={`nav-link ${route.page === 'add' ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/')
              }}
            >
              {m.navAdd}
            </a>
            <a
              href="#/review"
              class={`nav-link ${route.page === 'review' ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/review')
              }}
            >
              {m.navReview}
            </a>
            <a
              href="#/wordbooks"
              class={`nav-link ${
                route.page === 'home' ||
                route.page === 'wordbook' ||
                route.page === 'entry'
                  ? 'active'
                  : ''
              }`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/wordbooks')
              }}
            >
              {m.navWordbooks}
            </a>
            <a
              href="#/settings"
              class={`nav-link ${route.page === 'settings' ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/settings')
              }}
            >
              {m.navSettings}
            </a>
          </nav>

          <div class="sync-bar">
            <span
              class={syncLabel.className}
              title={status.errorMessage || syncLabel.text}
              onClick={() => {
                if (status.kind === 'error' || status.kind === 'unconfigured') {
                  navigate('/settings')
                }
              }}
              style={
                status.kind === 'error' || status.kind === 'unconfigured'
                  ? 'cursor:pointer'
                  : undefined
              }
            >
              {syncLabel.text}
            </span>
            {status.kind !== 'unconfigured' && (
              <button
                type="button"
                class="btn btn-sm"
                disabled={status.kind === 'syncing'}
                onClick={() => {
                  void syncEngine.syncNow()
                }}
              >
                {m.syncNow}
              </button>
            )}
            {!vocabUIConfigSignal.value.lockUiLang && (
              <button
                type="button"
                class="btn btn-sm"
                title={m.switchUiLangTitle}
                onClick={() => void setUiLang(lang === 'zh' ? 'en' : 'zh')}
              >
                {m.switchUiLangLabel}
              </button>
            )}
          </div>
        </div>
      </header>
    </>
  )
}
