import { DAILY_MW_HARD_LIMIT, getEntryLang, type Entry } from '../core/types'
import {
  getAllEntries,
  getSyncedSettings,
  getTodayUsageTotals,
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
  const hasLearners = Boolean(settings.mwKey.trim())
  const hasCollegiate = Boolean((settings.mwCollegiateKey ?? '').trim())
  if (!hasLearners && !hasCollegiate) {
    return {
      processed: 0,
      found: 0,
      notfound: 0,
      stoppedReason: 'no_key',
      quotaWarning: false
    }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      processed: 0,
      found: 0,
      notfound: 0,
      stoppedReason: 'offline',
      quotaWarning: false
    }
  }
  const totals = await getTodayUsageTotals()
  const learnersAvailable = hasLearners && totals.learners < DAILY_MW_HARD_LIMIT
  const collegiateAvailable = hasCollegiate && totals.collegiate < DAILY_MW_HARD_LIMIT
  if (!learnersAvailable && !collegiateAvailable) {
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
    ? allEntries.filter(
        (e) => e.id === targetEntryId && getEntryLang(e) === 'en'
      )
    : allEntries.filter((e) => e.status === 'pending' && getEntryLang(e) === 'en')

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
      const outcome = await lookupMerriamWebster(entry.query || entry.key, {
        learnersKey: settings.mwKey,
        collegiateKey: settings.mwCollegiateKey
      })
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
