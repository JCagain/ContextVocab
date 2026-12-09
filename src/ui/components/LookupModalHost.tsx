import { signal } from '@preact/signals'
import type { ComponentChildren, VNode } from 'preact'
import type { OccurrenceSource, TargetLang } from '../../core/types'
import {
  LookupModal,
  type LookupModalSlotContext,
  type LookupSaveResult
} from './LookupModal'

export interface OpenLookupModalParams {
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts?: string[]
  translation?: string
  source: OccurrenceSource
  lang?: TargetLang
  query?: string
  mode?: 'lookup' | 'direct-pending'
  renderSlot?: (ctx: LookupModalSlotContext) => ComponentChildren
  onSaved?: (result: LookupSaveResult) => void
  onClose?: () => void
}

interface HostModalState {
  sessionId: number
  params: OpenLookupModalParams
}

export const lookupModalHostSignal = signal<HostModalState | null>(null)
let nextSessionId = 1

export function openLookupModal(params: OpenLookupModalParams): void {
  lookupModalHostSignal.value = {
    sessionId: nextSessionId++,
    params
  }
}

export function closeLookupModal(): void {
  const current = lookupModalHostSignal.value
  if (!current) return
  lookupModalHostSignal.value = null
  current.params.onClose?.()
}

export function LookupModalHost(): VNode | null {
  const hostState = lookupModalHostSignal.value
  if (!hostState) return null
  const { sessionId, params } = hostState

  return (
    <LookupModal
      open
      sessionId={sessionId}
      mode={params.mode ?? 'lookup'}
      lang={params.lang}
      context={params.context}
      ranges={params.ranges}
      surface={params.surface}
      spellingParts={params.spellingParts}
      query={params.query}
      source={params.source}
      translation={params.translation}
      renderSlot={params.renderSlot}
      onSaved={(result) => {
        if (lookupModalHostSignal.value?.sessionId === sessionId) {
          lookupModalHostSignal.value = null
        }
        params.onSaved?.(result)
      }}
      onClose={() => {
        if (lookupModalHostSignal.value?.sessionId === sessionId) {
          lookupModalHostSignal.value = null
        }
        params.onClose?.()
      }}
    />
  )
}
