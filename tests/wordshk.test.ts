import { describe, expect, it } from 'vitest'
import compiledIndex from '../public/dict/wordshk-index.json'
import compiledJp from '../public/dict/wordshk-jp.json'
import compiledShard27 from '../public/dict/shards/27.json'
import {
  formatDictItemPos,
  WORDSHK_LABEL_MAP,
  WORDSHK_POS_MAP
} from '../src/core/wordshkTags'
import {
  buildDictDataFromWordshkEntries,
  createS2TNormalizer,
  isJyutpingQuery,
  lookupWordshkWithLoaders,
  normalizeJyutpingQuery,
  type WordshkIndexData,
  type WordshkJyutpingIndex,
  type WordshkShardData
} from '../src/dict/wordshk'
import { parseWordshkCsvRow } from '../src/dict/wordshkParser'

describe('Words.hk parser, tags, and lookup', () => {
  it('parses multi-headwords, variants, POS inheritance across ----, # cleanup, 1st bilingual eg, and unreviewed flag', () => {
    const cambridge = parseWordshkCsvRow([
      '122825',
      '劍橋:gim3 kiu4',
      [
        '(pos:名詞)(label:專名)',
        'yue:城市名；係#英國#英格蘭 東部同名郡嘅唯一城市',
        'eng:Cambridge, a city',
        '----',
        'yue:英國#郡 名',
        'eng:Cambridgeshire; typically called 劍橋郡',
        '----',
        'yue:劍橋大學嘅簡稱',
        'eng:the shorthand for the University of Cambridge'
      ].join('\n'),
      '',
      'OK',
      '已公開'
    ])
    expect(cambridge).not.toBeNull()
    expect(cambridge!.unreviewed).toBe(false)
    expect(cambridge!.headwords).toEqual([{ hw: '劍橋', readings: ['gim3 kiu4'] }])
    expect(cambridge!.senses).toHaveLength(3)
    expect(cambridge!.senses[1].posTags).toEqual(['名詞'])
    expect(cambridge!.senses[1].labelTags).toEqual(['專名'])

    const variantAndMultipleReadings = parseWordshkCsvRow([
      '113679',
      '聽證會:ting3 zing3 wui2,聽証會:ting3 zing3 wui2',
      [
        '(pos:名詞)',
        '<explanation>',
        'yue:一種法律程序',
        'eng:(legal) hearing',
        '<eg>',
        'yue:聽日要出席#聽證會。 (ting1 jat6 jiu3 ceot1 zik6 ting3 zing3 wui2)',
        'eng:He has to attend the #hearing tomorrow.',
        '<eg>',
        'yue:第二條例句',
        'eng:Second example ignored'
      ].join('\n'),
      '聽證會異體',
      '未經覆核，可能有錯漏 UNREVIEWED ENTRY - MAY CONTAIN ERRORS OR OMISSIONS',
      '未公開'
    ])
    expect(variantAndMultipleReadings).not.toBeNull()
    expect(variantAndMultipleReadings!.unreviewed).toBe(true)
    expect(variantAndMultipleReadings!.headwords).toHaveLength(2)
    expect(variantAndMultipleReadings!.variants).toEqual(['聽證會異體'])
    expect(variantAndMultipleReadings!.senses[0].eg).toEqual([
      '聽日要出席聽證會。 (ting1 jat6 jiu3 ceot1 zik6 ting3 zing3 wui2)',
      'He has to attend the hearing tomorrow.'
    ])

    // Skips NO DATA rows
    expect(
      parseWordshkCsvRow(['123951', '喀:haak6', '未有內容 NO DATA', '', 'UNREVIEWED'])
    ).toBeNull()
  })

  it('formats all 16 POS and 20 label tags in zh and en', () => {
    expect(Object.keys(WORDSHK_POS_MAP)).toHaveLength(16)
    expect(Object.keys(WORDSHK_LABEL_MAP)).toHaveLength(20)

    const item = {
      fl: '名詞 · 俚語',
      posTags: ['名詞'],
      labelTags: ['俚語']
    }
    expect(formatDictItemPos(item, 'zh')).toBe('名词 · 俚语')
    expect(formatDictItemPos(item, 'en')).toBe('noun · slang')
  })

  it('normalizes simplified queries, matches Hanzi & Jyutping, and returns suggestions', async () => {
    const index: WordshkIndexData = {
      version: 2,
      entryCount: 3,
      maxWordLen: 3,
      s2t: ['车听证会', '車聽證會'],
      hw: {
        尾班車: 100,
        聽證會: 101,
        表: [102, 103]
      }
    }
    const jpIndex: WordshkJyutpingIndex = {
      'mei5 baan1 ce1': '尾班車',
      'biu2': ['表', '錶']
    }
    const shardData: WordshkShardData = {
      '100': [
        [['尾班車', ['mei5 baan1 ce1']]],
        1,
        [[['名詞'], [], 'the last scheduled train, bus, etc.', ['港鐵尾班車', 'The last MTR train']]]
      ],
      '101': [
        [['聽證會', ['ting3 zing3 wui2']]],
        0,
        [[['名詞'], [], '(legal) hearing', null]]
      ]
    }
    const loaders = {
      getIndex: async () => index,
      getJpIndex: async () => jpIndex,
      getShard: async () => shardData
    }

    // Simplified query -> Traditional canonical headword
    const simpRes = await lookupWordshkWithLoaders('尾班车', loaders)
    expect(simpRes.kind).toBe('ok')
    if (simpRes.kind === 'ok') {
      expect(simpRes.dict.source).toBe('wordshk')
      expect(simpRes.dict.headword).toBe('尾班車')
      expect(simpRes.dict.items[0].unreviewed).toBe(true)
      expect(simpRes.dict.items[0].ipa).toBe('mei5 baan1 ce1')
      expect(simpRes.dict.items[0].examples?.[0]).toEqual({
        yue: '港鐵尾班車',
        eng: 'The last MTR train'
      })
    }

    // Toned Jyutping without spaces
    expect(normalizeJyutpingQuery('mei5baan1ce1')).toBe('mei5 baan1 ce1')
    expect(isJyutpingQuery('mei5baan1ce1')).toBe(true)
    expect(isJyutpingQuery('尾班車')).toBe(false)

    const jpUnique = await lookupWordshkWithLoaders('mei5baan1ce1', loaders)
    expect(jpUnique.kind).toBe('ok')
    if (jpUnique.kind === 'ok') {
      expect(jpUnique.dict.headword).toBe('尾班車')
    }

    // Tone-less Jyutping unique match
    const jpToneless = await lookupWordshkWithLoaders('mei baan ce', loaders)
    expect(jpToneless.kind).toBe('ok')

    // Ambiguous Jyutping -> suggestions
    const jpMulti = await lookupWordshkWithLoaders('biu2', loaders)
    expect(jpMulti).toEqual({ kind: 'suggestions', suggestions: ['表', '錶'] })

    // Fuzzy Hanzi prefix -> suggestions
    const fuzzy = await lookupWordshkWithLoaders('尾班', loaders)
    expect(fuzzy).toEqual({ kind: 'suggestions', suggestions: ['尾班車'] })

    const s2t = createS2TNormalizer(index.s2t)
    expect(s2t('听证会')).toBe('聽證會')
    expect(buildDictDataFromWordshkEntries([])).toBeNull()
  })

  it('verifies compiled public/dict assets exist and resolve real entries', async () => {
    const index = compiledIndex as unknown as WordshkIndexData
    const jpIndex = compiledJp as unknown as WordshkJyutpingIndex
    const shard27 = compiledShard27 as unknown as WordshkShardData
    expect(index.entryCount).toBeGreaterThan(50000)

    const loaders = {
      getIndex: async () => index,
      getJpIndex: async () => jpIndex,
      getShard: async (sid: number) => (sid === 27 ? shard27 : {})
    }

    const res = await lookupWordshkWithLoaders('尾班车', loaders)
    expect(res.kind).toBe('ok')
    if (res.kind === 'ok') {
      expect(res.dict.headword).toBe('尾班車')
      expect(res.dict.items[0].defs.length).toBeGreaterThan(0)
    }
  })
})
