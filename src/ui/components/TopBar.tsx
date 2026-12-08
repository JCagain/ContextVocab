import { syncEngine } from '../../sync/engine'
import { currentRoute, navigate } from '../router'
import { pwaUpdateAvailableSignal, syncStatusSignal } from '../state'

interface TopBarProps {
  onApplyPwaUpdate: () => void
}

function getSyncLabel(): { text: string; className: string } {
  const status = syncStatusSignal.value
  switch (status.kind) {
    case 'unconfigured':
      return { text: '未配置同步', className: 'sync-badge' }
    case 'synced':
      return { text: '已同步', className: 'sync-badge synced' }
    case 'syncing':
      return { text: '同步中…', className: 'sync-badge syncing' }
    case 'pending':
      return {
        text: `待同步 ${status.pendingCount} 项`,
        className: 'sync-badge pending'
      }
    case 'offline':
      return { text: '离线', className: 'sync-badge offline' }
    case 'error':
      return { text: '同步出错', className: 'sync-badge error' }
  }
}

export function TopBar({ onApplyPwaUpdate }: TopBarProps) {
  const route = currentRoute.value
  const syncLabel = getSyncLabel()
  const status = syncStatusSignal.value

  return (
    <>
      {pwaUpdateAvailableSignal.value && (
        <div
          class="update-banner"
          role="button"
          tabIndex={0}
          onClick={onApplyPwaUpdate}
        >
          有新版本，点击刷新
        </div>
      )}
      <header class="topbar">
        <div class="topbar-inner">
          <nav class="topbar-nav" aria-label="主导航">
            <a
              href="#/"
              class={`nav-link ${route.page === 'add' ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/')
              }}
            >
              + 录入
            </a>
            <a
              href="#/review"
              class={`nav-link ${route.page === 'review' ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/review')
              }}
            >
              背单词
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
              单词本
            </a>
            <a
              href="#/settings"
              class={`nav-link ${route.page === 'settings' ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/settings')
              }}
            >
              设置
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
                立即同步
              </button>
            )}
          </div>
        </div>
      </header>
    </>
  )
}
