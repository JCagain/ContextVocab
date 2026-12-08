import { getEntryLang, type Entry, type Occurrence, type UiLang } from './types'
import { formatDictItemPos } from './wordshkTags'

export const CSV_HEADERS_ZH = [
  '单词本',
  '词条',
  '词性',
  '音标',
  '释义',
  '上下文',
  '参考译文',
  '来源标签',
  '笔记',
  '收录时间',
  '阶段'
] as const

export const CSV_HEADERS_EN = [
  'Wordbook',
  'Entry',
  'POS',
  'Pronunciation',
  'Definition',
  'Context',
  'Translation',
  'Source Label',
  'Note',
  'Created At',
  'Stage'
] as const

export const CSV_HEADERS = CSV_HEADERS_ZH

export function escapeCsvCell(value: string): string {
  if (
    value.includes('"') ||
    value.includes(',') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

function formatTimestamp(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`
}

function getDefinitionText(entry: Entry, occ?: Occurrence): string {
  if (occ?.senses && occ.senses.length > 0) {
    return occ.senses.map((s) => s.text).join('; ')
  }
  const firstItem = entry.dict?.items[0]
  if (firstItem && firstItem.defs.length > 0) {
    return firstItem.defs.join('; ')
  }
  return ''
}

function getSourceLabel(occ?: Occurrence): string {
  if (!occ) return ''
  return occ.source.label ?? ''
}

function formatStageText(entry: Entry, uiLang: UiLang): string {
  const isYue = getEntryLang(entry) === 'yue'
  if (isYue) {
    if (uiLang === 'en') {
      return entry.card.stage === 'spelling' ? 'Jyutping' : 'Hanzi + Jyutping'
    }
    return entry.card.stage === 'spelling' ? '粤拼认读' : '汉字+粤拼认读'
  }
  if (uiLang === 'en') {
    return entry.card.stage === 'spelling' ? 'Spelling' : 'Recognition'
  }
  return entry.card.stage === 'spelling' ? '拼写' : '认读'
}

/**
 * 导出 CSV：UTF-8 带 BOM、CRLF 换行、标准 CSV 引号转义。
 * 每条出处一行；无出处的条目一行（出处列为空）。
 */
export function exportEntriesToCsv(
  entries: Entry[],
  wordbookNameMap: Map<string, string>,
  uiLang: UiLang = 'zh'
): string {
  const headers = uiLang === 'en' ? CSV_HEADERS_EN : CSV_HEADERS_ZH
  const rows: string[][] = [[...headers]]

  for (const entry of entries) {
    if (entry.deleted) continue
    const wbName = wordbookNameMap.get(entry.wordbookId) ?? ''
    const firstItem = entry.dict?.items[0]
    const fl = firstItem ? formatDictItemPos(firstItem, uiLang) : ''
    const ipa = firstItem?.ipa ?? ''
    const stageText = formatStageText(entry, uiLang)
    const activeOccurrences = entry.occurrences.filter((o) => !o.deleted)

    if (activeOccurrences.length === 0) {
      rows.push([
        wbName,
        entry.key,
        fl,
        ipa,
        getDefinitionText(entry),
        '',
        '',
        '',
        '',
        formatTimestamp(entry.createdAt),
        stageText
      ])
    } else {
      for (const occ of activeOccurrences) {
        rows.push([
          wbName,
          entry.key,
          fl,
          ipa,
          getDefinitionText(entry, occ),
          occ.context,
          occ.translation ?? '',
          getSourceLabel(occ),
          occ.note,
          formatTimestamp(occ.createdAt),
          stageText
        ])
      }
    }
  }

  const body = rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')
  return `\uFEFF${body}`
}
