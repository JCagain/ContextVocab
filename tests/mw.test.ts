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

import { createInitialCardState } from '../src/core/review'
import { getEntryAudioUrl, type Entry } from '../src/core/types'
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

  it('extracts derived uros audio and ipa when querying an undefined run-on', () => {
    const raw = [
      {
        meta: { id: 'happy', stems: ['happy', 'happily'] },
        hwi: {
          hw: 'hap*py',
          prs: [{ ipa: 'ˈhæpi', sound: { audio: 'happy001' } }]
        },
        fl: 'adjective',
        shortdef: ['feeling pleasure'],
        uros: [
          {
            ure: 'hap*pi*ly',
            fl: 'adverb',
            prs: [{ ipa: 'ˈhæpəli', sound: { audio: 'happil01' } }]
          }
        ]
      }
    ]
    const parsed = parseMwResponse('happily', raw, 1000, 'mw-learners')
    expect(parsed.kind).toBe('ok')
    if (parsed.kind !== 'ok') return
    expect(parsed.dict.items[0].ipa).toBe('ˈhæpəli')
    expect(parsed.dict.items[0].audioUrl).toBe(
      'https://media.merriam-webster.com/audio/prons/en/us/mp3/h/happil01.mp3'
    )
  })

  it('falls back to vrs audio when hwi.prs lacks sound.audio', () => {
    const raw = [
      {
        meta: { id: 'color', stems: ['color', 'colour'] },
        hwi: {
          hw: 'col*or',
          prs: [{ ipa: 'ˈkʌlɚ' }]
        },
        vrs: [
          {
            va: 'colour',
            prs: [{ sound: { audio: 'color001' } }]
          }
        ],
        fl: 'noun',
        shortdef: ['a quality such as red or blue']
      }
    ]
    const parsed = parseMwResponse('color', raw, 1000, 'mw-learners')
    expect(parsed.kind).toBe('ok')
    if (parsed.kind !== 'ok') return
    expect(parsed.dict.items[0].ipa).toBe('ˈkʌlɚ')
    expect(parsed.dict.items[0].audioUrl).toBe(
      'https://media.merriam-webster.com/audio/prons/en/us/mp3/c/color001.mp3'
    )
  })
})

describe('getEntryAudioUrl', () => {
  const makeEntry = (overrides: Partial<Entry> = {}): Entry => ({
    id: 'entry-1',
    wordbookId: 'wb-1',
    key: 'record',
    status: 'ok',
    query: 'record',
    metaUpdatedAt: 1000,
    occurrences: [],
    card: createInitialCardState(1000),
    createdAt: 1000,
    dict: {
      source: 'mw-learners',
      fetchedAt: 1000,
      headword: 'record',
      items: [
        {
          entryId: 'record:1',
          hw: 'record',
          fl: 'noun',
          audioUrl: 'https://example.com/record-noun.mp3',
          defs: ['a written account']
        },
        {
          entryId: 'record:2',
          hw: 'record',
          fl: 'verb',
          audioUrl: 'https://example.com/record-verb.mp3',
          defs: ['to write down']
        }
      ]
    },
    ...overrides
  })

  it('returns the first available audioUrl when no senses are selected', () => {
    const entry = makeEntry()
    expect(getEntryAudioUrl(entry)).toBe('https://example.com/record-noun.mp3')
  })

  it('prefers the audioUrl of the DictItem matched by active occurrence senses and ignores deleted occurrences', () => {
    const entry = makeEntry({
      occurrences: [
        {
          id: 'occ-deleted',
          context: 'Break the record.',
          ranges: [[10, 16]],
          surface: ['record'],
          spellingParts: ['record'],
          source: { kind: 'manual' },
          senses: [{ entryId: 'record:1', defIndex: 0, text: 'a written account' }],
          note: '',
          createdAt: 1000,
          updatedAt: 1000,
          deleted: true,
          deletedAt: 1100
        },
        {
          id: 'occ-active',
          context: 'We will record the talk.',
          ranges: [[8, 14]],
          surface: ['record'],
          spellingParts: ['record'],
          source: { kind: 'manual' },
          senses: [{ entryId: 'record:2', defIndex: 0, text: 'to write down' }],
          note: '',
          createdAt: 1000,
          updatedAt: 1000
        }
      ]
    })
    expect(getEntryAudioUrl(entry)).toBe('https://example.com/record-verb.mp3')
  })

  it('falls back to first available audioUrl when the sense-matched DictItem has no audioUrl', () => {
    const entry = makeEntry({
      dict: {
        source: 'mw-learners',
        fetchedAt: 1000,
        headword: 'record',
        items: [
          {
            entryId: 'record:1',
            hw: 'record',
            fl: 'noun',
            audioUrl: 'https://example.com/record-noun.mp3',
            defs: ['a written account']
          },
          {
            entryId: 'record:2',
            hw: 'record',
            fl: 'verb',
            defs: ['to write down']
          }
        ]
      },
      occurrences: [
        {
          id: 'occ-active',
          context: 'We will record the talk.',
          ranges: [[8, 14]],
          surface: ['record'],
          spellingParts: ['record'],
          source: { kind: 'manual' },
          senses: [{ entryId: 'record:2', defIndex: 0, text: 'to write down' }],
          note: '',
          createdAt: 1000,
          updatedAt: 1000
        }
      ]
    })
    expect(getEntryAudioUrl(entry)).toBe('https://example.com/record-noun.mp3')
  })

  it('returns undefined for Cantonese entries or English entries without audioUrl', () => {
    expect(getEntryAudioUrl(makeEntry({ lang: 'yue' }))).toBeUndefined()
    expect(
      getEntryAudioUrl(
        makeEntry({
          status: 'pending',
          dict: undefined
        })
      )
    ).toBeUndefined()
    expect(
      getEntryAudioUrl(
        makeEntry({
          dict: {
            source: 'manual',
            fetchedAt: 1000,
            headword: 'custom',
            items: [{ entryId: 'manual-1', hw: 'custom', fl: 'noun', defs: ['manual def'] }]
          }
        })
      )
    ).toBeUndefined()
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
