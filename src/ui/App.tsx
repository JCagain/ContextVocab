import { useI18n } from '../i18n'
import { PageErrorBoundary } from './components/PageErrorBoundary'
import { Toast } from './components/Toast'
import { TopBar } from './components/TopBar'
import { AddPage } from './pages/AddPage'
import { EntryDetailPage } from './pages/EntryDetailPage'
import { HomePage } from './pages/HomePage'
import { ReviewPage } from './pages/ReviewPage'
import { SettingsPage } from './pages/SettingsPage'
import { WordbookPage } from './pages/WordbookPage'
import { currentRoute } from './router'
import { fatalStorageErrorSignal } from './state'

interface AppProps {
  onApplyPwaUpdate: () => void
  loading?: boolean
}

export function App({ onApplyPwaUpdate, loading }: AppProps) {
  const { m } = useI18n()
  const fatalErr = fatalStorageErrorSignal.value
  if (fatalErr) {
    return (
      <div class="fatal-screen">
        <div class="fatal-box stack-sm">
          <h1 style="margin: 0; font-size: 1.25rem; color: var(--danger)">
            {m.fatalStorageTitle}
          </h1>
          <p style="margin: 0">{fatalErr.message}</p>
          <p class="small muted" style="margin: 0">
            {m.fatalStorageHint}
          </p>
        </div>
      </div>
    )
  }

  const route = currentRoute.value

  return (
    <div class="app-shell">
      <TopBar onApplyPwaUpdate={onApplyPwaUpdate} />
      <Toast />
      <main class="main-container">
        {loading ? (
          <p role="status">{m.loading}</p>
        ) : (
          <PageErrorBoundary key={JSON.stringify(route)}>
            {route.page === 'home' && <HomePage />}
            {route.page === 'add' && <AddPage />}
            {route.page === 'wordbook' && (
              <WordbookPage wordbookId={route.wordbookId} />
            )}
            {route.page === 'entry' && <EntryDetailPage entryId={route.entryId} />}
            {route.page === 'review' && (
              <ReviewPage initialWordbookId={route.wordbookId} />
            )}
            {route.page === 'settings' && <SettingsPage />}
          </PageErrorBoundary>
        )}
      </main>
    </div>
  )
}
