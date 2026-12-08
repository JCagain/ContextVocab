import { describe, expect, it } from 'vitest'
import {
  buildSelectionFromTokens,
  buildSpellingPartsFromRanges,
  detectContextLang,
  extractTokens,
  normalizeContext,
  tokenizeCantoneseContext,
  tokenizeContext,
  type CantoneseWordMatcher
} from '../src/core/tokenize'

describe('tokenizeContext & selection', () => {
  it('handles apostrophes, hyphens, curly apostrophes, and compound words as single tokens', () => {
    const text = "I don't know my well-known mother-in-law's friend, isn’t it 42?"
    const segments = tokenizeContext(text)
    const tokens = extractTokens(segments)
    expect(tokens.map((t) => t.text)).toEqual([
      'I',
      "don't",
      'know',
      'my',
      'well-known',
      "mother-in-law's",
      'friend',
      'isn’t',
      'it'
    ])
    for (const token of tokens) {
      expect(text.slice(token.start, token.end)).toBe(token.text)
    }
  })

  it('normalizes CRLF and trims leading/trailing blank lines while preserving internal newlines', () => {
    const raw = '\r\n  \r\nLine one.\r\n\r\nLine two.\n   \n'
    expect(normalizeContext(raw)).toBe('Line one.\n\nLine two.')
  })

  it('computes accurate multi-line offsets and cross-line contiguous vs non-contiguous spellingParts', () => {
    const text = 'She picked the heavy box\nup and never gave\nup on him.'
    const tokens = extractTokens(tokenizeContext(text))

    // Verify exact offsets across newlines
    for (const tok of tokens) {
      expect(text.slice(tok.start, tok.end)).toBe(tok.text)
    }

    // Non-contiguous across line: "picked" (idx 1) and "up" (idx 5)
    const pickedIdx = tokens.findIndex((t) => t.text === 'picked')
    const firstUpIdx = tokens.findIndex((t) => t.text === 'up')
    const nonContig = buildSelectionFromTokens(text, tokens, [firstUpIdx, pickedIdx])
    expect(nonContig.surface).toEqual(['picked', 'up'])
    expect(nonContig.spellingParts).toEqual(['picked', 'up'])
    expect(nonContig.query).toBe('picked up')
    expect(nonContig.preview).toBe('picked … up')
    expect(nonContig.ranges).toEqual([
      [tokens[pickedIdx].start, tokens[pickedIdx].end],
      [tokens[firstUpIdx].start, tokens[firstUpIdx].end]
    ])

    // Contiguous across line: "gave\nup"
    const gaveIdx = tokens.findIndex((t) => t.text === 'gave')
    const secondUpIdx = tokens.findIndex((t, i) => t.text === 'up' && i > gaveIdx)
    const contig = buildSelectionFromTokens(text, tokens, [gaveIdx, secondUpIdx])
    expect(contig.surface).toEqual(['gave', 'up'])
    expect(contig.spellingParts).toEqual(['gave up'])
    expect(contig.query).toBe('gave up')
    expect(contig.preview).toBe('gave up')
  })

  it('splits spellingParts when punctuation separates adjacent tokens', () => {
    const text = 'Wait, up!'
    const tokens = extractTokens(tokenizeContext(text))
    const sel = buildSelectionFromTokens(text, tokens, [0, 1])
    expect(sel.spellingParts).toEqual(['Wait', 'up'])
    expect(buildSpellingPartsFromRanges(text, sel.ranges, sel.surface)).toEqual([
      'Wait',
      'up'
    ])
  })

  it('detects context language and tokenizes Cantonese with FMM, char mode, S2T, English mix, and surrogate-pair Hanzi', () => {
    expect(detectContextLang('Hello world!')).toBe('en')
    expect(detectContextLang('搭 MTR 趕尾班車')).toBe('yue')

    const dictWords = new Set(['尾班車', '香港', '食飯', '寫字樓'])
    const s2tMap: Record<string, string> = { 尾: '尾', 班: '班', 车: '車', 赶: '趕' }
    const matcher: CantoneseWordMatcher = {
      maxWordLen: 4,
      hasWord: (w) => dictWords.has(w),
      normalizeS2T: (s) => Array.from(s, (c) => s2tMap[c] ?? c).join('')
    }

    const mixed = '搭 MTR 赶尾班车去𨋢口！'
    const wordSegs = tokenizeCantoneseContext(mixed, 'word', matcher)
    const wordTokens = extractTokens(wordSegs)
    expect(wordTokens.map((t) => t.text)).toEqual([
      '搭',
      'MTR',
      '赶',
      '尾班车',
      '去',
      '𨋢',
      '口'
    ])
    // Verify exact UTF-16 ranges including Plane-2 surrogate pair '𨋢'
    for (const tok of wordTokens) {
      expect(mixed.slice(tok.start, tok.end)).toBe(tok.text)
    }

    // Char mode splits '尾班车' into individual Hanzi while preserving 'MTR'
    const charTokens = extractTokens(tokenizeCantoneseContext(mixed, 'char', matcher))
    expect(charTokens.map((t) => t.text)).toEqual([
      '搭',
      'MTR',
      '赶',
      '尾',
      '班',
      '车',
      '去',
      '𨋢',
      '口'
    ])

    // Separable phrase selection: '食咗飯' -> '食 … 飯'
    const sepText = '你食咗飯未？'
    const sepTokens = extractTokens(tokenizeCantoneseContext(sepText, 'char'))
    const sepSel = buildSelectionFromTokens(sepText, sepTokens, [1, 3], 'yue')
    expect(sepSel.surface).toEqual(['食', '飯'])
    expect(sepSel.spellingParts).toEqual(['食', '飯'])
    expect(sepSel.preview).toBe('食 … 飯')
    expect(sepSel.query).toBe('食飯')

    // Contiguous Cantonese char selection joins without spaces
    const contigSel = buildSelectionFromTokens(
      mixed,
      charTokens,
      [3, 4, 5],
      'yue'
    )
    expect(contigSel.spellingParts).toEqual(['尾班车'])
    expect(contigSel.query).toBe('尾班车')
  })
})
