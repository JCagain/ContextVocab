import { describe, expect, it } from 'vitest'
import { exportEntriesToCsv } from '../src/core/csv'
import { mergeEntries, mergeWordbooks } from '../src/core/merge'
import {
  buildReviewQueue,
  checkSpelling,
  createInitialCardState,
  getSpellingAnswerParts
} from '../src/core/review'
import type { Entry, Occurrence, WordbookMeta } from '../src/core/types'

describe('external source compatibility', () => {
  it('preserves external payload across merge, review, and CSV export', () => {
    const extWordbook: WordbookMeta = {
      id: 'wb-ext',
      name: '双语阅读摘录',
      kind: 'external',
      createdAt: 1000,
      updatedAt: 1000
    }

    const extPayload = {
      bookId: 'book-42',
      segmentId: 'seg-108',
      versionId: 'v2',
      refs: ['para-3']
    }

    const extOcc: Occurrence = {
      id: 'occ-ext-1',
      context: 'The protagonist stumbled upon a hidden door.',
      ranges: [
        [16, 24],
        [25, 29]
      ],
      surface: ['stumbled', 'upon'],
      spellingParts: ['stumbled upon'],
      translation: '主角偶然发现了一扇隐藏的门。',
      source: {
        kind: 'external',
        app: 'bilingual-reader',
        refId: 'book-42#seg-108',
        label: 'Chapter 3 · The Hidden Door',
        payload: extPayload
      },
      note: '文学常见表达',
      createdAt: 2000,
      updatedAt: 2000
    }

    const entry: Entry = {
      id: 'entry-ext-1',
      wordbookId: 'wb-ext',
      key: 'stumble upon',
      status: 'ok',
      query: 'stumbled upon',
      metaUpdatedAt: 2000,
      occurrences: [extOcc],
      card: createInitialCardState(2000),
      createdAt: 2000
    }

    // Merge preserves external wordbook and occurrence payload
    const mergedWbs = mergeWordbooks([], [extWordbook], 3000)
    expect(mergedWbs[0].kind).toBe('external')

    const mergedEntries = mergeEntries([], [entry], 3000)
    const mergedOcc = mergedEntries[0].occurrences[0]
    expect(mergedOcc.source.kind).toBe('external')
    if (mergedOcc.source.kind === 'external') {
      expect(mergedOcc.source.payload).toEqual(extPayload)
      expect(mergedOcc.source.app).toBe('bilingual-reader')
    }

    // Review queue and spelling check work normally
    const queue = buildReviewQueue(mergedWbs, mergedEntries, ['wb-ext'], 'new', 3000)
    expect(queue).toHaveLength(1)
    const answerParts = getSpellingAnswerParts(queue[0], mergedOcc)
    expect(checkSpelling(['Stumbled upon'], answerParts).correct).toBe(true)

    // CSV export includes external source label
    const csv = exportEntriesToCsv(mergedEntries, new Map([['wb-ext', '双语阅读摘录']]))
    expect(csv).toContain('Chapter 3 · The Hidden Door')
    expect(csv).toContain('The protagonist stumbled upon a hidden door.')
  })
})
