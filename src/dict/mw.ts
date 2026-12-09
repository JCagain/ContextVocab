import {
  DAILY_MW_HARD_LIMIT,
  DAILY_MW_WARN_LIMIT,
  type DictData,
  type DictItem,
  type MwDictSource
} from '../core/types'
import { formatDateYYYYMMDD } from '../core/merge'
import {
  getDeviceLocal,
  getDictCache,
  getTodayUsageTotal,
  incrementTodayUsage,
  putDictCache,
  updateDeviceLocal
} from '../storage/repo'

const MW_ENDPOINTS: Record<MwDictSource, string> = {
  'mw-learners':
    'https://www.dictionaryapi.com/api/v3/references/learners/json',
  'mw-collegiate':
    'https://www.dictionaryapi.com/api/v3/references/collegiate/json'
}

export const MW_SOURCE_LABELS: Record<MwDictSource, string> = {
  'mw-learners': "Learner's",
  'mw-collegiate': 'Collegiate'
}

export interface MwApiKeys {
  learnersKey: string
  collegiateKey?: string
}

export function buildMwAudioUrl(audio: string): string {
  let subdir: string
  if (audio.startsWith('bix')) {
    subdir = 'bix'
  } else if (audio.startsWith('gg')) {
    subdir = 'gg'
  } else if (/^[^a-zA-Z]/.test(audio)) {
    subdir = 'number'
  } else {
    subdir = audio[0].toLowerCase()
  }
  return `https://media.merriam-webster.com/audio/prons/en/us/mp3/${subdir}/${audio}.mp3`
}

export function stripSyllableMarkers(hw: string): string {
  return hw.replace(/\*/g, '').trim()
}

/**
 * 清理 Merriam-Webster 定义文本中的内联标记（如 {bc}, {it}...{/it}, {sx|...} 等）。
 */
export function cleanMwMarkup(text: string): string {
  return text
    .replace(/\{bc\}/g, '')
    .replace(/\{ldquo\}/g, '“')
    .replace(/\{rdquo\}/g, '”')
    .replace(/\{(?:b|it|sc|sup|inf|wi|phrase|qword|parahw|gloss)\}/g, '')
    .replace(/\{\/(?:b|it|sc|sup|inf|wi|phrase|qword|parahw|gloss)\}/g, '')
    .replace(/\{(?:sx|a_link|d_link|i_link|et_link|mat|dxt)\|([^|}]+)(?:\|[^}]*)?\}/g, '$1')
    .replace(/\{dx(?:_def|_ety)?\}[\s\S]*?\{\/dx(?:_def|_ety)?\}/g, '')
    .replace(/\{ma\}[\s\S]*?\{\/ma\}/g, '')
    .replace(/\{[^}]+\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

interface MwPrs {
  ipa?: string
  mw?: string
  sound?: { audio?: string }
}

interface MwVr {
  va?: string
  prs?: MwPrs[]
}

interface MwUro {
  ure?: string
  fl?: string
  prs?: MwPrs[]
}

interface MwDro {
  drp?: string
  prs?: MwPrs[]
  vrs?: MwVr[]
  def?: { sseq?: unknown[][][] }[]
}

interface MwCx {
  cxl?: string
  cxtis?: { cxl?: string; cxt?: string }[]
}

interface MwRawEntry {
  meta?: {
    id?: string
    stems?: string[]
  }
  hwi?: {
    hw?: string
    prs?: MwPrs[]
  }
  vrs?: MwVr[]
  uros?: MwUro[]
  fl?: string
  shortdef?: string[]
  def?: { sseq?: unknown[][][] }[]
  dros?: MwDro[]
  cxs?: MwCx[]
}

function pickIpaAndAudio(prsList?: MwPrs[]): { ipa?: string; audio?: string } {
  const prs = prsList ?? []
  const ipa = prs.find((p) => p.ipa)?.ipa ?? prs.find((p) => p.mw)?.mw
  const audio = prs.find((p) => p.sound?.audio)?.sound?.audio
  return { ipa, audio }
}

/**
 * 从 def[].sseq / dros[].def[].sseq 递归提取释义文本（dt 节点中的 text）。
 */
export function extractDefsFromSseq(defBlocks?: { sseq?: unknown[][][] }[]): string[] {
  if (!Array.isArray(defBlocks)) return []
  const defs: string[] = []

  const collectDt = (dt: unknown): void => {
    if (!Array.isArray(dt)) return
    for (const part of dt) {
      if (Array.isArray(part) && part[0] === 'text' && typeof part[1] === 'string') {
        const cleaned = cleanMwMarkup(part[1])
        if (cleaned) defs.push(cleaned)
      }
    }
  }

  const visitSenseNode = (node: unknown): void => {
    if (!Array.isArray(node)) return
    const [kind, payload] = node
    if (
      (kind === 'sense' || kind === 'bs' || kind === 'sen') &&
      payload &&
      typeof payload === 'object'
    ) {
      const obj = payload as {
        dt?: unknown
        sense?: { dt?: unknown }
        sdsense?: { dt?: unknown }
      }
      if (obj.dt) collectDt(obj.dt)
      if (obj.sense?.dt) collectDt(obj.sense.dt)
      if (obj.sdsense?.dt) collectDt(obj.sdsense.dt)
    } else if (kind === 'pseq' && Array.isArray(payload)) {
      for (const child of payload) {
        visitSenseNode(child)
      }
    }
  }

  for (const block of defBlocks) {
    if (!Array.isArray(block.sseq)) continue
    for (const seqGroup of block.sseq) {
      if (!Array.isArray(seqGroup)) continue
      for (const item of seqGroup) {
        visitSenseNode(item)
      }
    }
  }

  return defs
}

function extractDefsFromCxs(cxs?: MwCx[]): string[] {
  if (!Array.isArray(cxs)) return []
  const defs: string[] = []
  for (const cx of cxs) {
    const targets = (cx.cxtis ?? [])
      .map((t) => [t.cxl, t.cxt].filter(Boolean).join(' ').trim())
      .filter(Boolean)
      .join(', ')
    const text = cleanMwMarkup([cx.cxl, targets].filter(Boolean).join(' '))
    if (text) defs.push(text)
  }
  return defs
}

export type ParseMwResult =
  | { kind: 'ok'; dict: DictData }
  | { kind: 'suggestions'; suggestions: string[] }
  | { kind: 'notfound' }

export function parseMwResponse(
  query: string,
  raw: unknown,
  fetchedAt = Date.now(),
  source: MwDictSource = 'mw-learners'
): ParseMwResult {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { kind: 'notfound' }
  }

  if (raw.every((item) => typeof item === 'string')) {
    return { kind: 'suggestions', suggestions: raw as string[] }
  }

  const entries = raw.filter(
    (item): item is MwRawEntry =>
      Boolean(item) && typeof item === 'object' && 'meta' in item
  )

  if (entries.length === 0) {
    return { kind: 'notfound' }
  }

  const normalizedQuery = query.trim().toLowerCase()
  const isPhraseQuery = /\s/.test(normalizedQuery)

  const droMatchedItems: DictItem[] = []
  const stemMatchedItems: DictItem[] = []
  const otherItems: DictItem[] = []

  entries.forEach((rawEntry, idx) => {
    const entryId = rawEntry.meta?.id ?? `entry-${idx}`
    const hw = stripSyllableMarkers(rawEntry.hwi?.hw ?? entryId.split(':')[0])
    const fl = rawEntry.fl ?? ''
    const basePrs = pickIpaAndAudio(rawEntry.hwi?.prs)
    let matchedSubPrs: { ipa?: string; audio?: string } | undefined
    if (hw.toLowerCase() !== normalizedQuery) {
      const matchedUro = rawEntry.uros?.find(
        (u) => stripSyllableMarkers(u.ure ?? '').toLowerCase() === normalizedQuery
      )
      if (matchedUro?.prs?.length) {
        matchedSubPrs = pickIpaAndAudio(matchedUro.prs)
      } else {
        const matchedVr = rawEntry.vrs?.find(
          (v) => stripSyllableMarkers(v.va ?? '').toLowerCase() === normalizedQuery
        )
        if (matchedVr?.prs?.length) {
          matchedSubPrs = pickIpaAndAudio(matchedVr.prs)
        }
      }
    }
    const fallbackSubAudio =
      rawEntry.vrs
        ?.map((v) => pickIpaAndAudio(v.prs).audio)
        .find((a) => Boolean(a)) ??
      rawEntry.uros
        ?.map((u) => pickIpaAndAudio(u.prs).audio)
        .find((a) => Boolean(a))
    const ipa = matchedSubPrs?.ipa ?? basePrs.ipa
    const audio = matchedSubPrs?.audio ?? basePrs.audio ?? fallbackSubAudio
    const audioUrl = audio ? buildMwAudioUrl(audio) : undefined
    let defs = Array.isArray(rawEntry.shortdef)
      ? rawEntry.shortdef.map((d) => cleanMwMarkup(d)).filter(Boolean)
      : []
    if (defs.length === 0 && Array.isArray(rawEntry.def)) {
      defs = extractDefsFromSseq(rawEntry.def)
    }
    if (defs.length === 0 && Array.isArray(rawEntry.cxs)) {
      defs = extractDefsFromCxs(rawEntry.cxs)
    }

    const stems = (rawEntry.meta?.stems ?? []).map((s) => s.toLowerCase())
    const isStemMatch =
      stems.includes(normalizedQuery) || hw.toLowerCase() === normalizedQuery

    if (defs.length > 0) {
      const dictItem: DictItem = {
        entryId,
        hw,
        fl,
        ipa,
        audioUrl,
        defs
      }
      if (isStemMatch) {
        stemMatchedItems.push(dictItem)
      } else {
        otherItems.push(dictItem)
      }
    }

    // Parse dros (defined run-ons / phrases)
    if (Array.isArray(rawEntry.dros)) {
      rawEntry.dros.forEach((dro, dIdx) => {
        if (!dro.drp) return
        const phrase = stripSyllableMarkers(dro.drp)
        const phraseLower = phrase.toLowerCase()
        const droDefs = extractDefsFromSseq(dro.def)
        if (droDefs.length === 0) return

        const droPrs = pickIpaAndAudio(dro.prs)
        const droVrPrs = dro.vrs
          ?.map((v) => pickIpaAndAudio(v.prs))
          .find((p) => Boolean(p.audio) || Boolean(p.ipa))
        const droIpa = droPrs.ipa ?? droVrPrs?.ipa ?? ipa
        const droAudio = droPrs.audio ?? droVrPrs?.audio
        const droAudioUrl = droAudio ? buildMwAudioUrl(droAudio) : audioUrl

        const droItem: DictItem = {
          entryId: `${entryId}:dro:${dIdx}`,
          hw: phrase,
          fl: fl ? `${fl} 短语` : 'phrase',
          ipa: droIpa,
          audioUrl: droAudioUrl,
          defs: droDefs
        }

        if (
          isPhraseQuery &&
          (phraseLower === normalizedQuery ||
            phraseLower.includes(normalizedQuery) ||
            normalizedQuery.includes(phraseLower))
        ) {
          droMatchedItems.push(droItem)
        } else if (isStemMatch) {
          otherItems.push(droItem)
        }
      })
    }
  })

  const items = [...droMatchedItems, ...stemMatchedItems, ...otherItems]
  if (items.length === 0) {
    return { kind: 'notfound' }
  }

  const headword = items[0].hw.toLowerCase()
  return {
    kind: 'ok',
    dict: {
      source,
      fetchedAt,
      headword,
      items
    }
  }
}

export type LookupOutcome =
  | {
      kind: 'ok'
      dict: DictData
      fromCache: boolean
      quotaWarning: boolean
      todayTotal: number
      fallbackFrom?: MwDictSource
    }
  | {
      kind: 'suggestions'
      suggestions: string[]
      fromCache: boolean
      quotaWarning: boolean
      todayTotal: number
    }
  | {
      kind: 'notfound'
      fromCache: boolean
      quotaWarning: boolean
      todayTotal: number
    }
  | {
      kind: 'error'
      reason: 'no_key' | 'invalid_key' | 'quota_exceeded' | 'offline' | 'network'
      message: string
    }

function makeServerLimitError(source: MwDictSource): LookupOutcome {
  const label = MW_SOURCE_LABELS[source]
  return {
    kind: 'error',
    reason: 'quota_exceeded',
    message: `韦氏 ${label} 词典今日额度已用完。请明天再试，或先「直接保存（待补查）」。`
  }
}

async function recordServerLimit(source: MwDictSource): Promise<void> {
  const today = formatDateYYYYMMDD(new Date())
  await updateDeviceLocal((local) => {
    if (source === 'mw-collegiate') {
      local.mwCollegiateQuotaBlockedDate = today
    } else {
      local.mwQuotaBlockedDate = today
    }
  })
}

async function lookupCachedOnly(
  query: string,
  source: MwDictSource
): Promise<Exclude<LookupOutcome, { kind: 'error' }> | null> {
  const cached = await getDictCache(query, source)
  if (!cached) return null
  const parsed = parseMwResponse(query, cached.raw, cached.fetchedAt, source)
  const todayTotal = await getTodayUsageTotal(new Date(), source)
  if (parsed.kind === 'ok') {
    return {
      kind: 'ok',
      dict: parsed.dict,
      fromCache: true,
      quotaWarning: false,
      todayTotal
    }
  }
  if (parsed.kind === 'suggestions') {
    return {
      kind: 'suggestions',
      suggestions: parsed.suggestions,
      fromCache: true,
      quotaWarning: false,
      todayTotal
    }
  }
  return {
    kind: 'notfound',
    fromCache: true,
    quotaWarning: false,
    todayTotal
  }
}

async function lookupSingleSource(
  query: string,
  source: MwDictSource,
  apiKey: string
): Promise<LookupOutcome> {
  const label = MW_SOURCE_LABELS[source]

  // 1. Check local cache first (no network, no quota)
  const cachedOutcome = await lookupCachedOnly(query, source)
  if (cachedOutcome) {
    return cachedOutcome
  }

  // 2. Validate key, network, quota
  const local = await getDeviceLocal()
  const blockedDate =
    source === 'mw-collegiate'
      ? local.mwCollegiateQuotaBlockedDate
      : local.mwQuotaBlockedDate
  if (blockedDate === formatDateYYYYMMDD(new Date())) {
    return makeServerLimitError(source)
  }

  const trimmedKey = apiKey.trim()
  if (!trimmedKey) {
    return {
      kind: 'error',
      reason: 'no_key',
      message: `尚未配置韦氏 ${label} 词典密钥。请前往「设置」填写，或先「直接保存（待补查）」。`
    }
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      kind: 'error',
      reason: 'offline',
      message: '当前处于离线状态，无法联网查词。可先「直接保存（待补查）」，联网后自动补查。'
    }
  }

  const url = `${MW_ENDPOINTS[source]}/${encodeURIComponent(query)}?key=${encodeURIComponent(
    trimmedKey
  )}`

  const usage = await incrementTodayUsage(source)
  if (usage.kind === 'server_limit') {
    return makeServerLimitError(source)
  }
  const { todayTotal } = usage
  if (usage.kind === 'local_limit') {
    return {
      kind: 'error',
      reason: 'quota_exceeded',
      message: `今日韦氏 ${label} API 查询额度已达上限（${todayTotal}/${DAILY_MW_HARD_LIMIT}）。请明天再试，或先「直接保存（待补查）」。`
    }
  }

  let response: Response
  try {
    response = await fetch(url)
  } catch {
    return {
      kind: 'error',
      reason: 'network',
      message: '网络请求失败，请检查网络连接，或先「直接保存（待补查）」。'
    }
  }

  if (response.status === 401 || response.status === 403) {
    return {
      kind: 'error',
      reason: 'invalid_key',
      message: `韦氏 ${label} 词典密钥无效或未订阅对应词典，请在「设置」检查密钥。`
    }
  }

  if (response.status === 429) {
    await recordServerLimit(source)
    return {
      kind: 'error',
      reason: 'quota_exceeded',
      message: `韦氏 ${label} 词典返回额度超限（429），已暂停该词典今日联网查词。可先「直接保存（待补查）」。`
    }
  }

  if (!response.ok) {
    return {
      kind: 'error',
      reason: 'network',
      message: `韦氏 ${label} 词典服务返回异常（HTTP ${response.status}），请稍后重试或先「直接保存（待补查）」。`
    }
  }

  const text = await response.text()
  let rawJson: unknown
  try {
    rawJson = JSON.parse(text)
  } catch {
    const lower = text.toLowerCase()
    if (lower.includes('invalid') && lower.includes('key')) {
      return {
        kind: 'error',
        reason: 'invalid_key',
        message: `韦氏 ${label} 词典密钥无效，请在「设置」重新核对。`
      }
    }
    if (lower.includes('limit') || lower.includes('quota')) {
      await recordServerLimit(source)
      return {
        kind: 'error',
        reason: 'quota_exceeded',
        message: `韦氏 ${label} 词典接口提示今日额度已用完，已暂停该词典今日联网查词。`
      }
    }
    return {
      kind: 'error',
      reason: 'network',
      message: `韦氏 ${label} 词典返回了无法解析的响应，请稍后重试。`
    }
  }

  await putDictCache(query, rawJson, source)
  const quotaWarning = todayTotal === DAILY_MW_WARN_LIMIT

  const parsed = parseMwResponse(query, rawJson, Date.now(), source)
  if (parsed.kind === 'ok') {
    return {
      kind: 'ok',
      dict: parsed.dict,
      fromCache: false,
      quotaWarning,
      todayTotal
    }
  }
  if (parsed.kind === 'suggestions') {
    return {
      kind: 'suggestions',
      suggestions: parsed.suggestions,
      fromCache: false,
      quotaWarning,
      todayTotal
    }
  }
  return {
    kind: 'notfound',
    fromCache: false,
    quotaWarning,
    todayTotal
  }
}

export interface LookupOptions {
  /** 指定词典源时仅查该词典，不自动回退 */
  source?: MwDictSource
}

export async function lookupMerriamWebster(
  rawQuery: string,
  keys: string | MwApiKeys,
  options?: LookupOptions
): Promise<LookupOutcome> {
  const query = rawQuery.trim().toLowerCase()
  if (!query) {
    return { kind: 'notfound', fromCache: true, quotaWarning: false, todayTotal: 0 }
  }

  const learnersKey = (typeof keys === 'string' ? keys : keys.learnersKey).trim()
  const collegiateKey = (typeof keys === 'string' ? '' : (keys.collegiateKey ?? '')).trim()

  // Explicit single-source lookup
  if (options?.source) {
    const targetKey = options.source === 'mw-collegiate' ? collegiateKey : learnersKey
    return lookupSingleSource(query, options.source, targetKey)
  }

  // Neither key configured -> try local caches before reporting no_key
  if (!learnersKey && !collegiateKey) {
    const cachedLearners = await lookupCachedOnly(query, 'mw-learners')
    if (cachedLearners?.kind === 'ok') return cachedLearners
    const cachedCollegiate = await lookupCachedOnly(query, 'mw-collegiate')
    if (cachedCollegiate?.kind === 'ok') {
      return cachedLearners
        ? { ...cachedCollegiate, fallbackFrom: 'mw-learners' }
        : cachedCollegiate
    }
    if (cachedLearners) return cachedLearners
    if (cachedCollegiate) return cachedCollegiate
    return {
      kind: 'error',
      reason: 'no_key',
      message:
        '尚未配置韦氏词典密钥。请前往「设置」填写 Learner\'s 或 Collegiate 密钥，或先「直接保存（待补查）」。'
    }
  }

  // Only Collegiate configured
  if (!learnersKey) {
    return lookupSingleSource(query, 'mw-collegiate', collegiateKey)
  }

  // Primary: Learner's
  const primary = await lookupSingleSource(query, 'mw-learners', learnersKey)
  if (!collegiateKey || primary.kind === 'ok') {
    return primary
  }

  // Fallback to Collegiate when Learner's returns notfound, suggestions, or quota_exceeded
  if (
    primary.kind === 'notfound' ||
    primary.kind === 'suggestions' ||
    (primary.kind === 'error' && primary.reason === 'quota_exceeded')
  ) {
    const fallback = await lookupSingleSource(query, 'mw-collegiate', collegiateKey)
    if (fallback.kind === 'ok') {
      const primaryWarn = primary.kind !== 'error' && primary.quotaWarning
      return {
        ...fallback,
        quotaWarning: primaryWarn || fallback.quotaWarning,
        fallbackFrom: 'mw-learners'
      }
    }
    if (fallback.kind === 'error') {
      return fallback
    }
    const primaryWarn = primary.kind !== 'error' && primary.quotaWarning
    if (fallback.kind === 'suggestions') {
      const mergedSuggestions = Array.from(
        new Set([
          ...fallback.suggestions,
          ...(primary.kind === 'suggestions' ? primary.suggestions : [])
        ])
      )
      return {
        ...fallback,
        suggestions: mergedSuggestions,
        quotaWarning: primaryWarn || fallback.quotaWarning
      }
    }
    // fallback.kind === 'notfound'
    if (primary.kind === 'suggestions') {
      return {
        ...primary,
        quotaWarning: primaryWarn || fallback.quotaWarning
      }
    }
    return {
      ...fallback,
      quotaWarning: primaryWarn || fallback.quotaWarning
    }
  }

  return primary
}
