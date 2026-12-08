import { describe, expect, it } from 'vitest'
import { escapeCsvCell, exportEntriesToCsv } from '../src/core/csv'
import { createInitialCardState } from '../src/core/review'
import type { Entry } from '../src/core/types'

describe('CSV export', () => {
  it('escapes quotes, commas, and newlines per RFC 4180', () => {
    expect(escapeCsvCell('plain')).toBe('plain')
    expect(escapeCsvCell('a,b')).toBe('"a,b"')
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""')
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"')
  })

  it('exports UTF-8 BOM, CRLF, multi-wordbook column, selected senses, and empty-occurrence rows', () => {
    const wbMap = new Map<string, string>([
      ['wb-1', '日常摘录'],
      ['wb-2', '专业词汇']
    ])

    const e1: Entry = {
      id: 'e1',
      wordbookId: 'wb-1',
      key: 'pick up',
      status: 'ok',
      query: 'pick up',
      dict: {
        source: 'mw-learners',
        fetchedAt: 1000,
        headword: 'pick up',
        items: [
          {
            entryId: 'pick:1',
            hw: 'pick up',
            fl: 'phrasal verb',
            ipa: 'ˈpɪk ˈʌp',
            defs: ['to lift', 'to learn']
          }
        ]
      },
      metaUpdatedAt: 1000,
      occurrences: [
        {
          id: 'occ-1',
          context: 'He said, "pick it up"\nnow.',
          ranges: [
            [10, 14],
            [18, 20]
          ],
          surface: ['pick', 'up'],
          spellingParts: ['pick', 'up'],
          translation: '他说，把它捡起来。',
          source: { kind: 'manual', label: '电影台词' },
          senses: [{ entryId: 'pick:1', defIndex: 0, text: 'to lift' }],
          note: '常用口语',
          createdAt: new Date('2026-12-02T08:30:00Z').getTime(),
          updatedAt: 1000
        }
      ],
      card: { ...createInitialCardState(1000), stage: 'spelling' },
      createdAt: 1000
    }

    const e2: Entry = {
      id: 'e2',
      wordbookId: 'wb-2',
      key: 'latency',
      status: 'ok',
      query: 'latency',
      dict: {
        source: 'mw-learners',
        fetchedAt: 1000,
        headword: 'latency',
        items: [
          {
            entryId: 'latency:1',
            hw: 'latency',
            fl: 'noun',
            defs: ['delay before transfer', 'dormant state']
          }
        ]
      },
      metaUpdatedAt: 1000,
      occurrences: [],
      card: createInitialCardState(1000),
      createdAt: new Date('2026-12-02T09:00:00Z').getTime()
    }

    const csv = exportEntriesToCsv([e1, e2], wbMap)
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv.includes('\r\n')).toBe(true)

    const lines = csv.slice(1).split('\r\n')
    expect(lines[0]).toBe('单词本,词条,词性,音标,释义,上下文,参考译文,来源标签,笔记,收录时间,阶段')
    // e1 has a newline inside quoted context, so check raw CSV contains properly escaped content
    expect(csv).toContain('日常摘录,pick up,phrasal verb,ˈpɪk ˈʌp,to lift,"He said, ""pick it up""\nnow.",他说，把它捡起来。,电影台词,常用口语,')
    expect(csv).toContain(',拼写\r\n')
    expect(csv).toContain('专业词汇,latency,noun,,delay before transfer; dormant state,,,,,')
    expect(csv.endsWith(',认读')).toBe(true)
  })

  it('exports Cantonese entries and English UI CSV headers with localized POS and stages', () => {
    const wbMap = new Map<string, string>([['wb-yue', 'Cantonese Notes']])
    const yueEntry: Entry = {
      id: 'e-yue-1',
      wordbookId: 'wb-yue',
      lang: 'yue',
      key: '尾班車',
      status: 'ok',
      query: '尾班車',
      dict: {
        source: 'wordshk',
        fetchedAt: 1000,
        headword: '尾班車',
        items: [
          {
            entryId: 'whk:122043',
            hw: '尾班車',
            fl: '名詞',
            posTags: ['名詞'],
            labelTags: ['俚語'],
            ipa: 'mei5 baan1 ce1',
            defs: ['the last scheduled train, bus, etc.']
          }
        ]
      },
      metaUpdatedAt: 1000,
      occurrences: [],
      card: { ...createInitialCardState(1000), stage: 'spelling' },
      createdAt: new Date('2026-12-08T10:00:00Z').getTime()
    }

    const csvEn = exportEntriesToCsv([yueEntry], wbMap, 'en')
    const linesEn = csvEn.slice(1).split('\r\n')
    expect(linesEn[0]).toBe(
      'Wordbook,Entry,POS,Pronunciation,Definition,Context,Translation,Source Label,Note,Created At,Stage'
    )
    expect(csvEn).toContain(
      'Cantonese Notes,尾班車,noun · slang,mei5 baan1 ce1,"the last scheduled train, bus, etc."'
    )
    expect(csvEn.endsWith(',Jyutping')).toBe(true)

    const csvZh = exportEntriesToCsv([yueEntry], wbMap, 'zh')
    expect(csvZh).toContain(',名词 · 俚语,mei5 baan1 ce1,')
    expect(csvZh.endsWith(',粤拼认读')).toBe(true)
  })
})
