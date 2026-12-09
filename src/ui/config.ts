import { signal } from '@preact/signals'
import type { ComponentChildren } from 'preact'
import type { Occurrence, TargetLang, UiLang } from '../core/types'
import { setRuntimeLocaleOverride } from '../i18n'

export interface VocabEmptyWelcomeAction {
  title?: string
  description?: string
  buttonLabel: string
  onClick: () => void
}

export interface JumpToSourceState {
  disabled?: boolean
  reason?: string
}

export interface VocabUIConfig {
  lockUiLang?: UiLang
  supportedTargetLangs?: TargetLang[]
  emptyWelcomeAction?: VocabEmptyWelcomeAction
  renderExtraRefs?: (occurrence: Occurrence) => ComponentChildren
  onJumpToSource?: (occurrence: Occurrence) => void
  getJumpToSourceState?: (occurrence: Occurrence) => JumpToSourceState | null
  renderExtraAppearance?: () => ComponentChildren
  renderExtraSettings?: () => ComponentChildren
}

export const vocabUIConfigSignal = signal<VocabUIConfig>({})

export function configureVocabUI(config: VocabUIConfig): void {
  vocabUIConfigSignal.value = { ...config }
  setRuntimeLocaleOverride(config.lockUiLang ?? null)
}
