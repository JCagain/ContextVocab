import { describe, expect, it } from 'vitest'
import {
  mergeEntries,
  mergeSettings,
  mergeUsage,
  mergeWordbooks
} from '../src/core/merge'
import { createInitialCardState } from '../src/core/review'
import { normalizeSettings } from '../src/core/normalize'
import {
  createDefaultSettings,
  TOMBSTONE_TTL_MS,
  type Entry,
  type Occurrence,
  type UsageRecord,
  type WordbookMeta
} from '../src/core/types'

function makeOcc(id: string, updatedAt: number, overrides: Partial<Occurrence> = {}): Occurrence {
  return {
    id,
    context: 'He picked it up.',
    ranges: [
      [3, 9],
      [13, 15]
    ],
    surface: ['picked', 'up'],
    spellingParts: ['picked', 'up'],
    source: { kind: 'manual', label: 'test' },
    note: '',
    createdAt: 1000,
    updatedAt,
    ...overrides
  }
}

function makeEntry(id: string, key: string, overrides: Partial<Entry> = {}): Entry {
  return {
    id,
    wordbookId: 'wb-1',
    key,
    status: 'ok',
    query: key,
    metaUpdatedAt: 1000,
    occurrences: [],
    card: createInitialCardState(1000),
    createdAt: 1000,
    ...overrides
  }
}

describe('merge rules', () => {
  it('preserves the latest explicit empty review scope across sync and reload', () => {
    const all = createDefaultSettings(1)
    const none = { ...all, reviewScopeIds: null, prefsUpdatedAt: 2 }
    expect(normalizeSettings(mergeSettings(all, none)).reviewScopeIds).toBeNull()
    expect(normalizeSettings(mergeSettings(none, all)).reviewScopeIds).toBeNull()
    expect(normalizeSettings(mergeSettings(none, createDefaultSettings(3))).reviewScopeIds).toEqual([])
  })

  it('merges wordbooks with LWW, tombstones, and 90-day cleanup', () => {
    const now = 1_000_000_000_000
    const local: WordbookMeta[] = [
      { id: 'wb-1', name: 'Old', kind: 'manual', createdAt: 1, updatedAt: 100 },
      {
        id: 'wb-2',
        name: 'ToDelete',
        kind: 'manual',
        createdAt: 2,
        updatedAt: 200,
        deleted: true,
        deletedAt: now - 1000
      },
      {
        id: 'wb-expired',
        name: 'Expired',
        kind: 'manual',
        createdAt: 3,
        updatedAt: 10,
        deleted: true,
        deletedAt: now - TOMBSTONE_TTL_MS - 1000
      }
    ]
    const remote: WordbookMeta[] = [
      { id: 'wb-1', name: 'New', kind: 'manual', createdAt: 1, updatedAt: 200 },
      { id: 'wb-2', name: 'ToDelete', kind: 'manual', createdAt: 2, updatedAt: 300 },
      { id: 'wb-3', name: 'RemoteOnly', kind: 'external', createdAt: 4, updatedAt: 400 }
    ]

    const merged = mergeWordbooks(local, remote, now)
    expect(merged.map((w) => w.id)).toEqual(['wb-1', 'wb-2', 'wb-3'])
    expect(merged.find((w) => w.id === 'wb-1')?.name).toBe('New')
    expect(merged.find((w) => w.id === 'wb-2')?.deleted).toBe(true)
    expect(merged.find((w) => w.id === 'wb-expired')).toBeUndefined()
  })

  it('never auto-merges entries with different ids even when key is identical', () => {
    const e1 = makeEntry('entry-1', 'run', { occurrences: [makeOcc('occ-1', 1000)] })
    const e2 = makeEntry('entry-2', 'run', { occurrences: [makeOcc('occ-2', 1000)] })
    const merged = mergeEntries([e1], [e2], 2000)
    expect(merged).toHaveLength(2)
    expect(merged.map((e) => e.id)).toEqual(['entry-1', 'entry-2'])
  })

  it('merges entry meta, occurrences union/tombstone, card state, and entry tombstone independently', () => {
    const localCard = createInitialCardState(5000)
    localCard.stage = 'spelling'
    localCard.streak = 3
    localCard.updatedAt = 5000

    const remoteCard = createInitialCardState(2000)
    remoteCard.updatedAt = 2000

    const local = makeEntry('e-1', 'bank', {
      metaUpdatedAt: 2000,
      card: localCard,
      occurrences: [
        makeOcc('occ-1', 2000, { note: 'old note' }),
        makeOcc('occ-2', 3000, { deleted: true, deletedAt: 4000 })
      ]
    })

    const remote = makeEntry('e-1', 'bank-updated', {
      metaUpdatedAt: 6000,
      card: remoteCard,
      occurrences: [
        makeOcc('occ-1', 5000, { note: 'new note' }),
        makeOcc('occ-2', 3500, { note: 'edited before delete' }),
        makeOcc('occ-3', 4500, { note: 'remote new occ' })
      ]
    })

    const merged = mergeEntries([local], [remote], 7000)
    expect(merged).toHaveLength(1)
    const entry = merged[0]
    expect(entry.key).toBe('bank-updated')
    expect(entry.card.stage).toBe('spelling')
    expect(entry.occurrences.map((o) => o.id)).toEqual(['occ-1', 'occ-2', 'occ-3'])
    expect(entry.occurrences.find((o) => o.id === 'occ-1')?.note).toBe('new note')
    expect(entry.occurrences.find((o) => o.id === 'occ-2')?.deleted).toBe(true)

    // Entry tombstone wins only if deletedAt > all other field timestamps
    const deletedLocal: Entry = { ...entry, deleted: true, deletedAt: 4000 }
    const stillAlive = mergeEntries([deletedLocal], [entry], 8000)[0]
    expect(stillAlive.deleted).toBeUndefined()

    const trulyDeletedLocal: Entry = { ...entry, deleted: true, deletedAt: 9000 }
    const deletedResult = mergeEntries([trulyDeletedLocal], [entry], 9500)[0]
    expect(deletedResult.deleted).toBe(true)
    expect(deletedResult.deletedAt).toBe(9000)
  })

  it('merges settings field-by-field by independent timestamps', () => {
    const local = createDefaultSettings(100)
    local.mwKey = 'local-key'
    local.mwKeyUpdatedAt = 500
    local.mwCollegiateKey = 'local-col-key'
    local.mwCollegiateKeyUpdatedAt = 200
    local.appearance = { fontSize: 20, maxWidth: 900, updatedAt: 200 }
    local.savedLabels = { items: ['A'], updatedAt: 600 }
    local.fsrs = { requestRetention: 0.85, maximumInterval: 1000, updatedAt: 100 }
    local.lastWordbookId = 'wb-local'
    local.prefsUpdatedAt = 700

    const remote = createDefaultSettings(100)
    remote.mwKey = 'remote-key'
    remote.mwKeyUpdatedAt = 300
    remote.mwCollegiateKey = 'remote-col-key'
    remote.mwCollegiateKeyUpdatedAt = 600
    remote.appearance = { fontSize: 16, maxWidth: 760, updatedAt: 400 }
    remote.savedLabels = { items: ['B'], updatedAt: 200 }
    remote.fsrs = { requestRetention: 0.92, maximumInterval: 36500, updatedAt: 800 }
    remote.lastWordbookId = 'wb-remote'
    remote.prefsUpdatedAt = 300

    const merged = mergeSettings(local, remote)
    expect(merged.mwKey).toBe('local-key')
    expect(merged.mwCollegiateKey).toBe('remote-col-key')
    expect(merged.mwCollegiateKeyUpdatedAt).toBe(600)
    expect(merged.appearance.fontSize).toBe(16)
    expect(merged.savedLabels.items).toEqual(['A'])
    expect(merged.fsrs.requestRetention).toBe(0.92)
    expect(merged.lastWordbookId).toBe('wb-local')
  })

  it('keeps local mwCollegiateKey when merging with legacy remote settings without it', () => {
    const local = createDefaultSettings(100)
    local.mwCollegiateKey = 'my-col-key'
    local.mwCollegiateKeyUpdatedAt = 500

    const legacyRemote = createDefaultSettings(100)
    delete legacyRemote.mwCollegiateKey
    delete legacyRemote.mwCollegiateKeyUpdatedAt

    const merged = mergeSettings(local, legacyRemote)
    expect(merged.mwCollegiateKey).toBe('my-col-key')
    expect(merged.mwCollegiateKeyUpdatedAt).toBe(500)
  })

  it('preserves wordbook/entry lang, uiLang, and lastYueWordbookId across sync merges', () => {
    const wbLocal: WordbookMeta = {
      id: 'wb-yue',
      name: '粵語筆記',
      kind: 'manual',
      lang: 'yue',
      createdAt: 10,
      updatedAt: 100
    }
    const wbRemote: WordbookMeta = {
      id: 'wb-yue',
      name: '粵語筆記 Renamed',
      kind: 'manual',
      lang: 'yue',
      createdAt: 10,
      updatedAt: 200
    }
    const mergedWb = mergeWordbooks([wbLocal], [wbRemote], 500)
    expect(mergedWb[0].lang).toBe('yue')
    expect(mergedWb[0].name).toBe('粵語筆記 Renamed')

    const eLocal = makeEntry('e-yue', '尾班車', { lang: 'yue', metaUpdatedAt: 100 })
    const eRemote = makeEntry('e-yue', '尾班車', { lang: 'yue', metaUpdatedAt: 200 })
    const mergedE = mergeEntries([eLocal], [eRemote], 500)
    expect(mergedE[0].lang).toBe('yue')

    const sLocal = createDefaultSettings(100)
    sLocal.uiLang = 'zh'
    sLocal.uiLangUpdatedAt = 200
    sLocal.lastYueWordbookId = 'wb-yue-1'
    sLocal.prefsUpdatedAt = 500

    const sRemote = createDefaultSettings(100)
    sRemote.uiLang = 'en'
    sRemote.uiLangUpdatedAt = 400
    sRemote.lastYueWordbookId = 'wb-yue-2'
    sRemote.prefsUpdatedAt = 300

    const mergedS = mergeSettings(sLocal, sRemote)
    expect(mergedS.uiLang).toBe('en')
    expect(mergedS.uiLangUpdatedAt).toBe(400)
    expect(mergedS.lastYueWordbookId).toBe('wb-yue-1')
  })

  it('merges usage taking max per device per day and keeps only recent 7 days', () => {
    const now = new Date('2026-12-02T12:00:00Z').getTime()
    const local: UsageRecord[] = [
      { date: '2026-11-20', devices: { d1: 50 } },
      {
        date: '2026-12-01',
        devices: { d1: 120, d2: 10 },
        collegiateDevices: { d1: 5 }
      },
      { date: '2026-12-02', devices: { d1: 30 } }
    ]
    const remote: UsageRecord[] = [
      {
        date: '2026-12-01',
        devices: { d1: 100, d2: 45 },
        collegiateDevices: { d1: 3, d2: 8 }
      },
      { date: '2026-12-02', devices: { d2: 20 } }
    ]
    const merged = mergeUsage(local, remote, now)
    expect(merged.map((u) => u.date)).toEqual(['2026-12-01', '2026-12-02'])
    expect(merged[0].devices).toEqual({ d1: 120, d2: 45 })
    expect(merged[0].collegiateDevices).toEqual({ d1: 5, d2: 8 })
    expect(merged[1].devices).toEqual({ d1: 30, d2: 20 })
    expect(merged[1].collegiateDevices).toBeUndefined()
  })
})
