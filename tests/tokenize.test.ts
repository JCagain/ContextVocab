import { describe, expect, it } from 'vitest'
import {
  buildSelectionFromTokens,
  buildSpellingPartsFromRanges,
  extractTokens,
  normalizeContext,
  tokenizeContext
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
})
