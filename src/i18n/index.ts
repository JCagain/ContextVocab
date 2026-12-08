import { computed } from '@preact/signals'
import type { UiLang } from '../core/types'
import { saveSyncedSettings } from '../storage/repo'
import { settingsSignal } from '../ui/state'
import { en } from './en'
import { zh, type Messages } from './zh'

const UI_LANG_STORAGE_KEY = 'context-vocab-ui-lang'

export function detectInitialUiLang(): UiLang {
  if (typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem(UI_LANG_STORAGE_KEY)
    if (stored === 'zh' || stored === 'en') {
      return stored
    }
  }
  if (typeof navigator !== 'undefined' && navigator.language) {
    return /^zh\b/i.test(navigator.language) ? 'zh' : 'en'
  }
  return 'zh'
}

export const uiLangSignal = computed<UiLang>(() => {
  const fromSettings = settingsSignal.value.uiLang
  if (fromSettings === 'zh' || fromSettings === 'en') {
    return fromSettings
  }
  return detectInitialUiLang()
})

export const messagesSignal = computed<Messages>(() =>
  uiLangSignal.value === 'en' ? en : zh
)

export function getMessages(lang: UiLang = uiLangSignal.value): Messages {
  return lang === 'en' ? en : zh
}

export function applyDocumentLocale(lang: UiLang): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(UI_LANG_STORAGE_KEY, lang)
    } catch {
      // Ignore storage failures
    }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
    document.title = lang === 'en' ? en.appTitle : zh.appTitle
  }
}

export async function setUiLang(next: UiLang): Promise<void> {
  applyDocumentLocale(next)
  const current = settingsSignal.value
  const updated = {
    ...current,
    uiLang: next,
    uiLangUpdatedAt: Date.now()
  }
  settingsSignal.value = updated
  await saveSyncedSettings(updated, true)
}

export function useI18n(): { lang: UiLang; m: Messages } {
  return {
    lang: uiLangSignal.value,
    m: messagesSignal.value
  }
}
