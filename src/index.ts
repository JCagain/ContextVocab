export * from './core'

export {
  configureDatabase,
  getDatabaseName,
  registerStorageExtension,
  getRegisteredStorageExtensions,
  getDB,
  verifyStorageReady,
  setStorageFatalListener,
  classifyStorageError,
  StorageUnavailableError,
  DB_NAME,
  DB_VERSION,
  type ContextVocabDB,
  type DictCacheRecord,
  type OutboxRecord,
  type ExtraStoreSpec,
  type StorageExtension
} from './storage/db'

export {
  enqueueOutbox,
  getOutboxPaths,
  clearOutboxIds,
  getDeviceLocal,
  updateDeviceLocal,
  getSyncedSettings,
  saveSyncedSettings,
  getAllWordbooks,
  repairLocalData,
  getWordbook,
  saveWordbook,
  createWordbook,
  updateWordbook,
  deleteWordbook,
  ensureDefaultWordbook,
  getAllEntries,
  getEntriesByWordbook,
  getEntriesByWordbookAndKey,
  getEntry,
  saveEntry,
  deleteEntry,
  mergeEntriesInSameWordbook,
  moveEntryToWordbook,
  getAllUsage,
  getTodayUsageTotals,
  getTodayUsageTotal,
  incrementTodayUsage,
  exportAllDataBundle,
  importDataBundle,
  clearAllLocalData,
  getOccurrencesByBook,
  updateOccurrencesByBook,
  batchUpdateOccurrences,
  onLocalMutation,
  PATH_WORDBOOK_INDEX,
  PATH_SETTINGS,
  PATH_USAGE,
  wordbookFilePath
} from './storage/repo'

export {
  syncEngine,
  prettyJson,
  registerSyncFileExtension,
  type SyncPushResult,
  type SyncFileExtension
} from './sync/engine'

export {
  testGitHubConnection,
  GitHubApiError,
  type GitHubConfig
} from './sync/github'

export {
  ensureWordshkIndex,
  setWordshkDictBaseUrl,
  lookupWordshk,
  type WordshkLookupOutcome
} from './dict/wordshk'

export {
  lookupMerriamWebster,
  MW_SOURCE_LABELS,
  type LookupOutcome
} from './dict/mw'

export { runPendingBackfill, type BackfillSummary } from './dict/backfill'

export {
  useI18n,
  getMessages,
  setUiLang,
  applyDocumentLocale,
  detectInitialUiLang,
  uiLangSignal,
  messagesSignal
} from './i18n'
export type { Messages } from './i18n/zh'

export {
  currentRoute,
  navigate,
  initRouter,
  parseHash,
  setCustomNavigate,
  type Route
} from './ui/router'

export {
  configureVocabUI,
  vocabUIConfigSignal,
  type VocabUIConfig,
  type VocabEmptyWelcomeAction,
  type JumpToSourceState
} from './ui/config'

export {
  wordbooksSignal,
  entriesSignal,
  settingsSignal,
  todayUsageSignal,
  todayCollegiateUsageSignal,
  syncStatusSignal,
  toastSignal,
  pwaUpdateAvailableSignal,
  fatalStorageErrorSignal,
  refreshAppState,
  onAppStateRefresh,
  applyAppearanceVars,
  showToast,
  playAudioUrl,
  downloadTextFile
} from './ui/state'

export { bootstrapVocab, type BootstrapVocabOptions } from './ui/bootstrap'

export { HomePage } from './ui/pages/HomePage'
export { AddPage } from './ui/pages/AddPage'
export { WordbookPage } from './ui/pages/WordbookPage'
export {
  EntryDetailPage,
  type EntryDetailPageProps
} from './ui/pages/EntryDetailPage'
export { ReviewPage, type ReviewPageProps } from './ui/pages/ReviewPage'
export { SettingsPage, type SettingsPageProps } from './ui/pages/SettingsPage'

export {
  LookupModal,
  resolveLookupModalDefaults,
  type LookupModalProps,
  type LookupModalSlotContext,
  type LookupSaveResult
} from './ui/components/LookupModal'
export {
  LookupModalHost,
  openLookupModal,
  closeLookupModal,
  lookupModalHostSignal,
  type OpenLookupModalParams
} from './ui/components/LookupModalHost'
export { Toast } from './ui/components/Toast'
export { TopBar } from './ui/components/TopBar'
export { HighlightedContext } from './ui/components/HighlightedContext'
export { ConfirmDialog } from './ui/components/ConfirmDialog'
export { ManualDictEditor } from './ui/components/ManualDictEditor'
export { PageErrorBoundary } from './ui/components/PageErrorBoundary'
