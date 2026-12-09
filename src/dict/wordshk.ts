import type { CantoneseWordMatcher } from '../core/tokenize'
import type { DictData, DictExample, DictItem } from '../core/types'

export interface WordshkIndexData {
  version: number
  entryCount: number
  maxWordLen: number
  s2t: [string, string]
  hw: Record<string, number | number[]>
}

export type WordshkJyutpingIndex = Record<string, string | string[]>

export type WordshkRawSenseTuple = [
  string[], // posTags
  string[], // labelTags
  string, // eng
  [string, string] | null // [egYue, egEng] | null
]

export type WordshkRawEntryTuple = [
  [string, string[]][], // headwords: [hw, readings][]
  0 | 1, // unreviewed flag
  WordshkRawSenseTuple[] // senses
]

export type WordshkShardData = Record<string, WordshkRawEntryTuple>

export type WordshkLookupOutcome =
  | { kind: 'ok'; dict: DictData }
  | { kind: 'suggestions'; suggestions: string[] }
  | { kind: 'notfound' }
  | { kind: 'error'; message: string }

const SHARD_COUNT = 32

let indexCache: WordshkIndexData | null = null
let indexPromise: Promise<WordshkIndexData> | null = null
let s2tFnCache: ((s: string) => string) | null = null
let matcherCache: CantoneseWordMatcher | null = null

let jpIndexCache: WordshkJyutpingIndex | null = null
let jpIndexPromise: Promise<WordshkJyutpingIndex> | null = null

const shardCache = new Map<number, WordshkShardData>()
const shardPromises = new Map<number, Promise<WordshkShardData>>()
let customDictBaseUrl: string | null = null

export function setWordshkDictBaseUrl(url: string | null): void {
  const trimmed = url?.trim()
  if (!trimmed) {
    customDictBaseUrl = null
    return
  }
  customDictBaseUrl = trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

export function createS2TNormalizer(s2t: [string, string]): (text: string) => string {
  const [simpStr, tradStr] = s2t
  const simpChars = Array.from(simpStr)
  const tradChars = Array.from(tradStr)
  const map = new Map<string, string>()
  const len = Math.min(simpChars.length, tradChars.length)
  for (let i = 0; i < len; i++) {
    map.set(simpChars[i], tradChars[i])
  }
  return (text: string): string => {
    let out = ''
    for (const ch of text) {
      out += map.get(ch) ?? ch
    }
    return out
  }
}

export function normalizeJyutpingQuery(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/([a-z]+[1-6])(?=[a-z])/g, '$1 ')
    .replace(/\s+/g, ' ')
}

export function isJyutpingQuery(raw: string): boolean {
  const trimmed = raw.trim()
  return /^[a-z0-9\s]+$/i.test(trimmed) && /[a-z]/i.test(trimmed)
}

function toIdArray(val: number | number[] | undefined): number[] {
  if (val === undefined) return []
  return Array.isArray(val) ? val : [val]
}

function toStrArray(val: string | string[] | undefined): string[] {
  if (val === undefined) return []
  return Array.isArray(val) ? val : [val]
}

function getDictBaseUrl(): string {
  if (customDictBaseUrl) return customDictBaseUrl
  const base = import.meta.env.BASE_URL || '/'
  return `${base.endsWith('/') ? base : `${base}/`}dict/`
}

export async function loadWordshkIndexData(): Promise<WordshkIndexData> {
  if (indexCache) return indexCache
  if (!indexPromise) {
    indexPromise = fetch(`${getDictBaseUrl()}wordshk-index.json`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const data = (await res.json()) as WordshkIndexData
        indexCache = data
        s2tFnCache = createS2TNormalizer(data.s2t)
        matcherCache = {
          maxWordLen: data.maxWordLen,
          hasWord: (w: string) => Object.prototype.hasOwnProperty.call(data.hw, w),
          normalizeS2T: s2tFnCache
        }
        return data
      })
      .catch((err) => {
        indexPromise = null
        throw err
      })
  }
  return indexPromise
}

export async function ensureWordshkIndex(): Promise<CantoneseWordMatcher> {
  await loadWordshkIndexData()
  if (!matcherCache) {
    throw new Error('Failed to initialize Words.hk matcher')
  }
  return matcherCache
}

async function loadWordshkJyutpingData(): Promise<WordshkJyutpingIndex> {
  if (jpIndexCache) return jpIndexCache
  if (!jpIndexPromise) {
    jpIndexPromise = fetch(`${getDictBaseUrl()}wordshk-jp.json`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const data = (await res.json()) as WordshkJyutpingIndex
        jpIndexCache = data
        return data
      })
      .catch((err) => {
        jpIndexPromise = null
        throw err
      })
  }
  return jpIndexPromise
}

async function loadWordshkShard(shardId: number): Promise<WordshkShardData> {
  const cached = shardCache.get(shardId)
  if (cached) return cached
  let promise = shardPromises.get(shardId)
  if (!promise) {
    const file = `${String(shardId).padStart(2, '0')}.json`
    promise = fetch(`${getDictBaseUrl()}shards/${file}`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const data = (await res.json()) as WordshkShardData
        shardCache.set(shardId, data)
        return data
      })
      .catch((err) => {
        shardPromises.delete(shardId)
        throw err
      })
    shardPromises.set(shardId, promise)
  }
  return promise
}

export function buildDictDataFromWordshkEntries(
  entries: { id: number; raw: WordshkRawEntryTuple }[],
  fetchedAt = Date.now()
): DictData | null {
  if (entries.length === 0) return null

  const items: DictItem[] = []
  let primaryHeadword = ''

  for (const { id, raw } of entries) {
    const [headwords, unreviewedFlag, senses] = raw
    if (headwords.length === 0 || senses.length === 0) continue

    const mainHw = headwords[0][0]
    if (!primaryHeadword) primaryHeadword = mainHw

    const readings: string[] = []
    const seenReadings = new Set<string>()
    for (const [, rList] of headwords) {
      for (const r of rList) {
        if (!seenReadings.has(r)) {
          seenReadings.add(r)
          readings.push(r)
        }
      }
    }
    const jyutping = readings.join(' / ') || undefined
    const unreviewed = unreviewedFlag === 1

    // Group senses sharing the same (posTags, labelTags) inside this entry
    const groups = new Map<
      string,
      {
        posTags: string[]
        labelTags: string[]
        defs: string[]
        examples: (DictExample | null)[]
      }
    >()

    for (const [posTags, labelTags, eng, eg] of senses) {
      const groupKey = `${posTags.join(',')}|${labelTags.join(',')}`
      let group = groups.get(groupKey)
      if (!group) {
        group = { posTags, labelTags, defs: [], examples: [] }
        groups.set(groupKey, group)
      }
      group.defs.push(eng)
      group.examples.push(eg ? { yue: eg[0], eng: eg[1] } : null)
    }

    let groupIdx = 0
    for (const g of groups.values()) {
      const hasExamples = g.examples.some((ex) => ex !== null)
      items.push({
        entryId: groupIdx === 0 ? `whk:${id}` : `whk:${id}:${groupIdx}`,
        hw: mainHw,
        fl: [...g.posTags, ...g.labelTags].join(' · '),
        posTags: g.posTags.length > 0 ? g.posTags : undefined,
        labelTags: g.labelTags.length > 0 ? g.labelTags : undefined,
        unreviewed: unreviewed || undefined,
        ipa: jyutping,
        defs: g.defs,
        examples: hasExamples ? g.examples : undefined
      })
      groupIdx++
    }
  }

  if (items.length === 0 || !primaryHeadword) return null

  return {
    source: 'wordshk',
    fetchedAt,
    headword: primaryHeadword,
    items
  }
}

export async function lookupWordshkWithLoaders(
  rawQuery: string,
  loaders: {
    getIndex: () => Promise<WordshkIndexData>
    getJpIndex: () => Promise<WordshkJyutpingIndex>
    getShard: (shardId: number) => Promise<WordshkShardData>
  }
): Promise<WordshkLookupOutcome> {
  const q = rawQuery.trim()
  if (!q) return { kind: 'notfound' }

  const index = await loaders.getIndex()
  const normalizeS2T = createS2TNormalizer(index.s2t)

  const resolveIdsToDict = async (ids: number[]): Promise<WordshkLookupOutcome> => {
    const uniqueIds = Array.from(new Set(ids))
    const shardIds = Array.from(new Set(uniqueIds.map((id) => id & (SHARD_COUNT - 1))))
    const shardList = await Promise.all(shardIds.map((sid) => loaders.getShard(sid)))
    const shardMap = new Map<number, WordshkShardData>()
    shardIds.forEach((sid, idx) => shardMap.set(sid, shardList[idx]))

    const resolved: { id: number; raw: WordshkRawEntryTuple }[] = []
    for (const id of uniqueIds) {
      const shard = shardMap.get(id & (SHARD_COUNT - 1))
      const raw = shard?.[String(id)]
      if (raw) resolved.push({ id, raw })
    }
    const dict = buildDictDataFromWordshkEntries(resolved)
    return dict ? { kind: 'ok', dict } : { kind: 'notfound' }
  }

  // 1. Jyutping reverse search
  if (isJyutpingQuery(q)) {
    const jpIndex = await loaders.getJpIndex()
    const normJp = normalizeJyutpingQuery(q)

    const exactMatches = toStrArray(jpIndex[normJp])
    if (exactMatches.length === 1) {
      const targetHw = exactMatches[0]
      const ids = toIdArray(index.hw[targetHw])
      if (ids.length > 0) {
        return resolveIdsToDict(ids)
      }
    }
    if (exactMatches.length > 1) {
      return { kind: 'suggestions', suggestions: exactMatches.slice(0, 20) }
    }

    // Tone-less fallback search
    const toneLessQuery = normJp.replace(/[1-6]/g, '')
    if (toneLessQuery) {
      const candidates: string[] = []
      const seen = new Set<string>()
      for (const [jpKey, hwVal] of Object.entries(jpIndex)) {
        if (jpKey.replace(/[1-6]/g, '') === toneLessQuery) {
          for (const hw of toStrArray(hwVal)) {
            if (!seen.has(hw)) {
              seen.add(hw)
              candidates.push(hw)
              if (candidates.length >= 20) break
            }
          }
        }
        if (candidates.length >= 20) break
      }
      if (candidates.length === 1) {
        const ids = toIdArray(index.hw[candidates[0]])
        if (ids.length > 0) {
          return resolveIdsToDict(ids)
        }
      }
      if (candidates.length > 1) {
        return { kind: 'suggestions', suggestions: candidates }
      }
    }

    return { kind: 'notfound' }
  }

  // 2. Exact Hanzi / variant / Simplified-to-Traditional match
  const normQ = normalizeS2T(q)
  const exactIds = toIdArray(index.hw[q])
  const normIds = normQ !== q ? toIdArray(index.hw[normQ]) : []
  const mergedIds = Array.from(new Set([...exactIds, ...normIds]))

  if (mergedIds.length > 0) {
    return resolveIdsToDict(mergedIds)
  }

  // 3. Prefix & substring fuzzy suggestions
  const prefixMatches: string[] = []
  const containsMatches: string[] = []
  const seenSug = new Set<string>()
  const targets = normQ !== q ? [q, normQ] : [q]

  for (const key of Object.keys(index.hw)) {
    if (seenSug.has(key)) continue
    if (targets.some((t) => key.startsWith(t))) {
      seenSug.add(key)
      prefixMatches.push(key)
      if (prefixMatches.length >= 12) break
    } else if (
      containsMatches.length < 12 &&
      targets.some((t) => key.includes(t))
    ) {
      seenSug.add(key)
      containsMatches.push(key)
    }
  }

  const suggestions = [...prefixMatches, ...containsMatches].slice(0, 12)
  if (suggestions.length > 0) {
    return { kind: 'suggestions', suggestions }
  }

  return { kind: 'notfound' }
}

export async function lookupWordshk(rawQuery: string): Promise<WordshkLookupOutcome> {
  try {
    return await lookupWordshkWithLoaders(rawQuery, {
      getIndex: loadWordshkIndexData,
      getJpIndex: loadWordshkJyutpingData,
      getShard: loadWordshkShard
    })
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'Words.hk lookup failed'
    }
  }
}
