import { useState } from 'preact/hooks'
import { saveSyncedSettings } from '../storage/repo'
import { settingsSignal, showToast, wordbooksSignal } from './state'

export function useReviewScope(initialWordbookId?: string) {
  const [singleBook, setSingleBook] = useState(initialWordbookId)
  const [savingScope, setSavingScope] = useState(false)
  const wordbooks = wordbooksSignal.value
  const scope = singleBook ? [singleBook] : settingsSignal.value.reviewScopeIds
  const allByDefault = scope === undefined || scope?.length === 0
  const selectedIds = new Set(wordbooks
    .filter(wb => allByDefault || scope?.includes(wb.id))
    .map(wb => wb.id))
  const allSelected = wordbooks.length > 0 && selectedIds.size === wordbooks.length

  const setReviewScope = async (ids: string[] | null) => {
    const updated = { ...settingsSignal.value, reviewScopeIds: ids, prefsUpdatedAt: Date.now() }
    setSavingScope(true)
    try {
      await saveSyncedSettings(updated)
      settingsSignal.value = updated
      setSingleBook(undefined)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingScope(false)
    }
  }

  return { selectedIds, allSelected, singleBook, savingScope, setReviewScope }
}
