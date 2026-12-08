import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeviceLocal, MwDictSource } from '../src/core/types'

const cacheStore = new Map<string, { query: string; fetchedAt: number; raw: unknown }>()
const usageCounts: Record<MwDictSource, number> = {
  'mw-learners': 0,
  'mw-collegiate': 0
}
let deviceLocal: DeviceLocal = {
  deviceId: 'dev-1',
  github: { owner: '', repo: '', token: '', branch: 'main' },
  syncedShas: {},
  lastPullAt: 0,
  lastPushAt: 0
}

vi.mock('../src/storage/repo', () => ({
  getDictCache: vi.fn(async (query: string, source: MwDictSource = 'mw-learners') => {
    const key =
      source === 'mw-collegiate'
        ? `mw-collegiate:${query.trim().toLowerCase()}`
        : query.trim().toLowerCase()
    return cacheStore.get(key)
  }),
  putDictCache: vi.fn(
    async (query: string, raw: unknown, source: MwDictSource = 'mw-learners') => {
      const key =
        source === 'mw-collegiate'
          ? `mw-collegiate:${query.trim().toLowerCase()}`
          : query.trim().toLowerCase()
      cacheStore.set(key, { query: key, fetchedAt: Date.now(), raw })
    }
  ),
  getDeviceLocal: vi.fn(async () => deviceLocal),
  updateDeviceLocal: vi.fn(async (fn?: (local: DeviceLocal) => void) => {
    fn?.(deviceLocal)
    return deviceLocal
  }),
  getTodayUsageTotal: vi.fn(
    async (_now?: Date, source: MwDictSource = 'mw-learners') => usageCounts[source]
  ),
  incrementTodayUsage: vi.fn(async (source: MwDictSource = 'mw-learners') => {
    usageCounts[source] += 1
    return { kind: 'counted' as const, todayTotal: usageCounts[source] }
  })
}))

import { lookupMerriamWebster, parseMwResponse } from '../src/dict/mw'

const SAMPLE_COLLEGIATE_ENTRY = [
  {
    meta: { id: 'susurrus', stems: ['susurrus', 'susurruses'] },
    hwi: {
      hw: 'su*sur*rus',
      prs: [
        { mw: 'sə-ˈsər-əs' },
        { sound: { audio: 'susurr01' } }
      ]
    },
    fl: 'noun',
    shortdef: ['a whispering or rustling sound : murmur']
  }
]

const SAMPLE_LEARNERS_ENTRY = [
  {
    meta: { id: 'ephemeral', stems: ['ephemeral'] },
    hwi: {
      hw: 'ephem*er*al',
      prs: [{ ipa: 'ɪˈfɛmərəl', sound: { audio: 'epheme02' } }]
    },
    fl: 'adjective',
    shortdef: ['lasting a very short time']
  }
]

describe('parseMwResponse for Collegiate & Learner entries', () => {
  it('parses Collegiate mw pronunciation, audio across prs, and tags source as mw-collegiate', () => {
    const parsed = parseMwResponse('susurrus', SAMPLE_COLLEGIATE_ENTRY, 1000, 'mw-collegiate')
    expect(parsed.kind).toBe('ok')
    if (parsed.kind !== 'ok') return
    expect(parsed.dict.source).toBe('mw-collegiate')
    expect(parsed.dict.headword).toBe('susurrus')
    expect(parsed.dict.items[0].ipa).toBe('sə-ˈsər-əs')
    expect(parsed.dict.items[0].audioUrl).toBe(
      'https://media.merriam-webster.com/audio/prons/en/us/mp3/s/susurr01.mp3'
    )
    expect(parsed.dict.items[0].defs).toEqual(['a whispering or rustling sound : murmur'])
  })

  it('falls back to cxs cross-reference text when shortdef and def are empty', () => {
    const raw = [
      {
        meta: { id: 'spake', stems: ['spake'] },
        hwi: { hw: 'spake' },
        fl: 'verb',
        shortdef: [],
        cxs: [{ cxl: 'archaic past tense of', cxtis: [{ cxt: 'speak' }] }]
      }
    ]
    const parsed = parseMwResponse('spake', raw, 1000, 'mw-collegiate')
    expect(parsed.kind).toBe('ok')
    if (parsed.kind !== 'ok') return
    expect(parsed.dict.items[0].defs).toEqual(['archaic past tense of speak'])
  })
})

describe('lookupMerriamWebster fallback to Collegiate', () => {
  beforeEach(() => {
    cacheStore.clear()
    usageCounts['mw-learners'] = 0
    usageCounts['mw-collegiate'] = 0
    deviceLocal = {
      deviceId: 'dev-1',
      github: { owner: '', repo: '', token: '', branch: 'main' },
      syncedShas: {},
      lastPullAt: 0,
      lastPushAt: 0
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses Learner result directly without calling Collegiate when Learner finds the word', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(SAMPLE_LEARNERS_ENTRY))
    vi.stubGlobal('fetch', fetchMock)

    const res = await lookupMerriamWebster('ephemeral', {
      learnersKey: 'lk-123',
      collegiateKey: 'ck-456'
    })

    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    expect(res.dict.source).toBe('mw-learners')
    expect(res.fallbackFrom).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/references/learners/json/ephemeral')
  })

  it('automatically falls back to Collegiate when Learner returns notfound or suggestions', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(['saurus', 'usurper']))
      .mockResolvedValueOnce(Response.json(SAMPLE_COLLEGIATE_ENTRY))
    vi.stubGlobal('fetch', fetchMock)

    const res = await lookupMerriamWebster('susurrus', {
      learnersKey: 'lk-123',
      collegiateKey: 'ck-456'
    })

    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    expect(res.dict.source).toBe('mw-collegiate')
    expect(res.fallbackFrom).toBe('mw-learners')
    expect(res.dict.headword).toBe('susurrus')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/references/learners/json/susurrus')
    expect(String(fetchMock.mock.calls[1][0])).toContain('/references/collegiate/json/susurrus')
    expect(usageCounts['mw-learners']).toBe(1)
    expect(usageCounts['mw-collegiate']).toBe(1)

    // Subsequent lookup hits both caches with zero additional fetches
    const cachedRes = await lookupMerriamWebster('susurrus', {
      learnersKey: 'lk-123',
      collegiateKey: 'ck-456'
    })
    expect(cachedRes.kind).toBe('ok')
    if (cachedRes.kind !== 'ok') return
    expect(cachedRes.fromCache).toBe(true)
    expect(cachedRes.dict.source).toBe('mw-collegiate')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('falls back to Collegiate when Learner hits 429 quota limit', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('limit exceeded', { status: 429 }))
      .mockResolvedValueOnce(Response.json(SAMPLE_COLLEGIATE_ENTRY))
    vi.stubGlobal('fetch', fetchMock)

    const res = await lookupMerriamWebster('susurrus', {
      learnersKey: 'lk-123',
      collegiateKey: 'ck-456'
    })

    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    expect(res.dict.source).toBe('mw-collegiate')
    expect(res.fallbackFrom).toBe('mw-learners')
    expect(deviceLocal.mwQuotaBlockedDate).toBeDefined()
    expect(deviceLocal.mwCollegiateQuotaBlockedDate).toBeUndefined()
  })

  it('merges deduplicated suggestions when both dictionaries return suggestions', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(['alpha', 'beta']))
      .mockResolvedValueOnce(Response.json(['gamma', 'alpha']))
    vi.stubGlobal('fetch', fetchMock)

    const res = await lookupMerriamWebster('alpa', {
      learnersKey: 'lk-123',
      collegiateKey: 'ck-456'
    })

    expect(res.kind).toBe('suggestions')
    if (res.kind !== 'suggestions') return
    expect(res.suggestions).toEqual(['gamma', 'alpha', 'beta'])
  })

  it('supports querying Collegiate explicitly or when only Collegiate key is configured', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(SAMPLE_COLLEGIATE_ENTRY))
    vi.stubGlobal('fetch', fetchMock)

    const explicitRes = await lookupMerriamWebster(
      'susurrus',
      { learnersKey: 'lk-123', collegiateKey: 'ck-456' },
      { source: 'mw-collegiate' }
    )
    expect(explicitRes.kind).toBe('ok')
    if (explicitRes.kind !== 'ok') return
    expect(explicitRes.dict.source).toBe('mw-collegiate')
    expect(explicitRes.fallbackFrom).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/references/collegiate/json/susurrus')
  })
})
