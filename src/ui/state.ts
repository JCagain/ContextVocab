import { signal } from '@preact/signals'
import {
  createDefaultSettings,
  DEFAULT_FONT_SIZE,
  DEFAULT_MAX_WIDTH,
  type Entry,
  type SyncedSettings,
  type SyncStatusInfo,
  type WordbookMeta
} from '../core/types'
import { applyDocumentLocale, detectInitialUiLang, getMessages } from '../i18n'
import {
  ensureDefaultWordbook,
  getAllEntries,
  getAllWordbooks,
  getSyncedSettings,
  getTodayUsageTotals
} from '../storage/repo'
import type { StorageUnavailableError } from '../storage/db'

export const wordbooksSignal = signal<WordbookMeta[]>([])
export const entriesSignal = signal<Entry[]>([])
export const settingsSignal = signal<SyncedSettings>(createDefaultSettings())
export const todayUsageSignal = signal<number>(0)
export const todayCollegiateUsageSignal = signal<number>(0)
export const syncStatusSignal = signal<SyncStatusInfo>({
  kind: 'unconfigured',
  pendingCount: 0,
  lastSyncAt: 0
})
export const toastSignal = signal<string | null>(null)
export const pwaUpdateAvailableSignal = signal<boolean>(false)
export const fatalStorageErrorSignal = signal<StorageUnavailableError | null>(null)

let toastTimer: number | null = null

export function showToast(message: string, durationMs = 2800): void {
  toastSignal.value = message
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer)
  }
  toastTimer = window.setTimeout(() => {
    toastSignal.value = null
    toastTimer = null
  }, durationMs)
}

export function applyAppearanceVars(settings: SyncedSettings): void {
  const effectiveLang = settings.uiLang ?? detectInitialUiLang()
  applyDocumentLocale(effectiveLang)
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const fontSize = settings.appearance.fontSize || DEFAULT_FONT_SIZE
  const maxWidth = settings.appearance.maxWidth || DEFAULT_MAX_WIDTH
  root.style.setProperty('--font-size', `${fontSize}px`)
  root.style.setProperty('--container-max-width', `${maxWidth}px`)
}

export async function refreshAppState(ensureDefault = false): Promise<void> {
  if (ensureDefault) {
    const preSettings = await getSyncedSettings()
    const lang = preSettings.uiLang ?? detectInitialUiLang()
    await ensureDefaultWordbook('en', getMessages(lang).defaultWordbookEn)
  }
  const [wordbooks, entries, settings, todayUsage] = await Promise.all([
    getAllWordbooks(false),
    getAllEntries(false),
    getSyncedSettings(),
    getTodayUsageTotals()
  ])
  wordbooksSignal.value = wordbooks
  entriesSignal.value = entries
  settingsSignal.value = settings
  todayUsageSignal.value = todayUsage.learners
  todayCollegiateUsageSignal.value = todayUsage.collegiate
  applyAppearanceVars(settings)
}

export function playAudioUrl(url?: string): void {
  if (!url) return
  const audio = new Audio(url)
  audio.play().catch(() => {
    showToast(getMessages().audioPlayFail)
  })
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
