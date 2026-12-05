import {
  DAILY_MW_HARD_LIMIT,
  DAILY_MW_WARN_LIMIT,
  type DictData,
  type DictItem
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

const MW_LEARNERS_ENDPOINT =
  'https://www.dictionaryapi.com/api/v3/references/learners/json'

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
    .replace(/\{[^}]+\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

interface MwPrs {
  ipa?: string
  sound?: { audio?: string }
}

interface MwDro {
  drp?: string
  def?: { sseq?: unknown[][][] }[]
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
  fl?: string
  shortdef?: string[]
  dros?: MwDro[]
}

/**
 * 从 dros[].def[].sseq 递归提取释义文本（dt 节点中的 text）。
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

export type ParseMwResult =
  | { kind: 'ok'; dict: DictData }
  | { kind: 'suggestions'; suggestions: string[] }
  | { kind: 'notfound' }

export function parseMwResponse(
  query: string,
  raw: unknown,
  fetchedAt = Date.now()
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
    const firstPr = rawEntry.hwi?.prs?.[0]
    const ipa = firstPr?.ipa
    const audio = firstPr?.sound?.audio
    const audioUrl = audio ? buildMwAudioUrl(audio) : undefined
    const defs = Array.isArray(rawEntry.shortdef)
      ? rawEntry.shortdef.map((d) => cleanMwMarkup(d)).filter(Boolean)
      : []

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

        const droItem: DictItem = {
          entryId: `${entryId}:dro:${dIdx}`,
          hw: phrase,
          fl: fl ? `${fl} 短语` : 'phrase',
          ipa,
          audioUrl,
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
      source: 'mw-learners',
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

const serverLimitForToday: LookupOutcome = {
  kind: 'error',
  reason: 'quota_exceeded',
  message: '韦氏词典今日额度已用完。请明天再试，或先「直接保存（待补查）」。'
}

async function recordServerLimit(): Promise<void> {
  const today = formatDateYYYYMMDD(new Date())
  await updateDeviceLocal((local) => {
    local.mwQuotaBlockedDate = today
  })
}

export async function lookupMerriamWebster(
  rawQuery: string,
  mwKey: string
): Promise<LookupOutcome> {
  const query = rawQuery.trim().toLowerCase()
  if (!query) {
    return { kind: 'notfound', fromCache: true, quotaWarning: false, todayTotal: 0 }
  }

  // 1. Check local cache first (no network, no quota)
  const cached = await getDictCache(query)
  if (cached) {
    const parsed = parseMwResponse(query, cached.raw, cached.fetchedAt)
    const todayTotal = await getTodayUsageTotal()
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

  // 2. Validate key, network, quota
  const local = await getDeviceLocal()
  if (local.mwQuotaBlockedDate === formatDateYYYYMMDD(new Date())) {
    return serverLimitForToday
  }

  const trimmedKey = mwKey.trim()
  if (!trimmedKey) {
    return {
      kind: 'error',
      reason: 'no_key',
      message:
        '尚未配置韦氏词典密钥。请前往「设置」填写 Learner\'s 密钥，或先「直接保存（待补查）」。'
    }
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      kind: 'error',
      reason: 'offline',
      message: '当前处于离线状态，无法联网查词。可先「直接保存（待补查）」，联网后自动补查。'
    }
  }

  const url = `${MW_LEARNERS_ENDPOINT}/${encodeURIComponent(query)}?key=${encodeURIComponent(
    trimmedKey
  )}`

  const usage = await incrementTodayUsage()
  if (usage.kind === 'server_limit') {
    return serverLimitForToday
  }
  const { todayTotal } = usage
  if (usage.kind === 'local_limit') {
    return {
      kind: 'error',
      reason: 'quota_exceeded',
      message: `今日韦氏 API 查询额度已达上限（${todayTotal}/${DAILY_MW_HARD_LIMIT}）。请明天再试，或先「直接保存（待补查）」。`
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
      message: '韦氏词典密钥无效或未订阅 Learner\'s 词典，请在「设置」检查密钥。'
    }
  }

  if (response.status === 429) {
    await recordServerLimit()
    return {
      kind: 'error',
      reason: 'quota_exceeded',
      message: '韦氏词典返回额度超限（429），已暂停联网查词。可先「直接保存（待补查）」。'
    }
  }

  if (!response.ok) {
    return {
      kind: 'error',
      reason: 'network',
      message: `韦氏词典服务返回异常（HTTP ${response.status}），请稍后重试或先「直接保存（待补查）」。`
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
        message: '韦氏词典密钥无效，请在「设置」重新核对。'
      }
    }
    if (lower.includes('limit') || lower.includes('quota')) {
      await recordServerLimit()
      return {
        kind: 'error',
        reason: 'quota_exceeded',
        message: '韦氏词典接口提示今日额度已用完，已暂停联网查词。'
      }
    }
    return {
      kind: 'error',
      reason: 'network',
      message: '韦氏词典返回了无法解析的响应，请稍后重试。'
    }
  }

  await putDictCache(query, rawJson)
  const quotaWarning = todayTotal === DAILY_MW_WARN_LIMIT

  const parsed = parseMwResponse(query, rawJson, Date.now())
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
