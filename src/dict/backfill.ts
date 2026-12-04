import { DAILY_MW_HARD_LIMIT, type Entry } from '../core/types'
import {
  getAllEntries,
  getSyncedSettings,
  getTodayUsageTotal,
  saveEntry
} from '../storage/repo'
import { lookupMerriamWebster } from './mw'

export interface BackfillSummary {
  processed: number
  found: number
  notfound: number
  stoppedReason?: 'no_key' | 'invalid_key' | 'quota_exceeded' | 'offline' | 'network'
  quotaWarning: boolean
}

let running = false

/**
 * 依次补查所有 status === 'pending' 的词条；无结果或仅建议时转为 notfound。
 */
export async function runPendingBackfill(
  targetEntryId?: string
): Promise<BackfillSummary> {
  if (running && !targetEntryId) {
    return { processed: 0, found: 0, notfound: 0, quotaWarning: false }
  }

  const settings = await getSyncedSettings()
  if (!settings.mwKey.trim()) {
    return {
      processed: 0,
      found: 0,
      notfound: 0,
      stoppedReason: 'no_key',
      quotaWarning: false
    }
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      processed: 0,
      found: 0,
      notfound: 0,
      stoppedReason: 'offline',
      quotaWarning: false
    }
  }
  const used = await getTodayUsageTotal()
  if (used >= DAILY_MW_HARD_LIMIT) {
    return {
      processed: 0,
      found: 0,
      notfound: 0,
      stoppedReason: 'quota_exceeded',
      quotaWarning: false
    }
  }

  const allEntries = await getAllEntries(false)
  const pending: Entry[] = targetEntryId
    ? allEntries.filter((e) => e.id === targetEntryId)
    : allEntries.filter((e) => e.status === 'pending')

  if (pending.length === 0) {
    return { processed: 0, found: 0, notfound: 0, quotaWarning: false }
  }

  running = true
  let processed = 0
  let found = 0
  let notfound = 0
  let quotaWarning = false
  let stoppedReason: BackfillSummary['stoppedReason']

  try {
    for (const entry of pending) {
      const outcome = await lookupMerriamWebster(entry.query || entry.key, settings.mwKey)
      if (outcome.kind === 'error') {
        stoppedReason = outcome.reason
        break
      }
      if (outcome.quotaWarning) {
        quotaWarning = true
      }
      processed++
      const now = Date.now()
      if (outcome.kind === 'ok') {
        found++
        await saveEntry(
          {
            ...entry,
            status: 'ok',
            dict: outcome.dict,
            metaUpdatedAt: now
          },
          true
        )
      } else {
        // empty array or suggestions only -> mark notfound so auto-backfill won't waste quota
        notfound++
        await saveEntry(
          {
            ...entry,
            status: 'notfound',
            metaUpdatedAt: now
          },
          true
        )
      }
    }
  } finally {
    running = false
  }

  return { processed, found, notfound, stoppedReason, quotaWarning }
}
