import { describe, expect, it } from 'vitest'
import { Rating } from 'ts-fsrs'
import {
  advanceReviewQueue,
  applyReviewGrade,
  buildReviewQueue,
  checkSpelling,
  createInitialCardState,
  deserializeFsrsCard,
  getEntryJyutping,
  gradeToFsrsRating,
  maskContextForSpelling,
  maskDefinitionForSpelling,
  nextStageAndStreak,
  pickNextOccurrence,
  serializeFsrsCard
} from '../src/core/review'
import type { Entry, Occurrence, WordbookMeta } from '../src/core/types'

function makeEntry(
  id: string,
  wordbookId: string,
  reps: number,
  due: number,
  deleted = false
): Entry {
  const card = createInitialCardState(due)
  card.fsrs.reps = reps
  card.fsrs.due = due
  return {
    id,
    wordbookId,
    key: id,
    status: 'ok',
    query: id,
    metaUpdatedAt: 1000,
    occurrences: [],
    card,
    createdAt: 1000,
    deleted: deleted || undefined,
    deletedAt: deleted ? 2000 : undefined
  }
}

describe('review queue & FSRS logic', () => {
  it('filters queue by wordbooks, excludes deleted items, and separates due vs new queues', () => {
    const now = 10_000
    const wordbooks: WordbookMeta[] = [
      { id: 'wb-1', name: 'A', kind: 'manual', createdAt: 1, updatedAt: 1 },
      { id: 'wb-2', name: 'B', kind: 'manual', createdAt: 2, updatedAt: 2 },
      {
        id: 'wb-del',
        name: 'Del',
        kind: 'manual',
        createdAt: 3,
        updatedAt: 3,
        deleted: true,
        deletedAt: 4
      }
    ]
    const entries: Entry[] = [
      makeEntry('due-late', 'wb-1', 2, 9000),
      makeEntry('due-early', 'wb-1', 1, 5000),
      makeEntry('not-due', 'wb-1', 1, 20000),
      makeEntry('new-1', 'wb-1', 0, 1000),
      makeEntry('new-2', 'wb-2', 0, 1000),
      makeEntry('due-wb2', 'wb-2', 3, 4000),
      makeEntry('del-entry', 'wb-1', 1, 1000, true),
      makeEntry('in-del-wb', 'wb-del', 1, 1000)
    ]

    const dueWb1 = buildReviewQueue(wordbooks, entries, ['wb-1'], 'due', now)
    expect(dueWb1.map((e) => e.id)).toEqual(['due-early', 'due-late'])

    const dueAll = buildReviewQueue(wordbooks, entries, [], 'due', now)
    expect(dueAll.map((e) => e.id)).toEqual(['due-wb2', 'due-early', 'due-late'])
    expect(buildReviewQueue(wordbooks, entries, null, 'due', now)).toEqual([])
    expect(buildReviewQueue(wordbooks, entries, null, 'new', now)).toEqual([])

    const newAll = buildReviewQueue(wordbooks, entries, undefined, 'new', now, () => 0.1)
    expect(new Set(newAll.map((e) => e.id))).toEqual(new Set(['new-1', 'new-2']))
  })

  it('finishes the first pass before repeating new cards and only repeats cards that are due', () => {
    const initial = 'abcdefg'.split('').map(id => makeEntry(id, 'wb', 0, 0))
    const reviewed = new Map<string, Entry>()
    let queue = initial
    for (const [index, entry] of initial.entries()) {
      expect(queue[0].id).toBe(entry.id)
      const due = entry.id === 'a' ? 2 : entry.id === 'b' ? 3 : 100
      queue = advanceReviewQueue(queue, makeEntry(entry.id, 'wb', 1, due), reviewed, 'new', index)
    }
    expect(queue.map(e => e.id)).toEqual(['a', 'b'])
    queue = advanceReviewQueue(queue, makeEntry('a', 'wb', 2, 100), reviewed, 'new', 7)
    queue = advanceReviewQueue(queue, makeEntry('b', 'wb', 2, 100), reviewed, 'new', 8)
    expect(queue).toEqual([])
  })

  it('keeps the three-card reinsertion position in due review sessions', () => {
    const queue = 'abcdef'.split('').map(id => makeEntry(id, 'wb', 1, 0))
    const dueAgain = makeEntry('x', 'wb', 2, 10)
    const reviewed = new Map([[dueAgain.id, dueAgain]])
    const next = advanceReviewQueue(queue, makeEntry('a', 'wb', 2, 100), reviewed, 'due', 10)
    expect(next.map(e => e.id)).toEqual(['b', 'c', 'd', 'x', 'e', 'f'])
  })

  it('serializes and deserializes FSRS Date <-> timestamp accurately', () => {
    const now = 1700000000000
    const cardState = createInitialCardState(now)
    const updated = applyReviewGrade(
      cardState,
      'good',
      { requestRetention: 0.9, maximumInterval: 36500 },
      now,
      false
    )
    expect(typeof updated.fsrs.due).toBe('number')
    expect(typeof updated.fsrs.last_review).toBe('number')

    const restored = deserializeFsrsCard(updated.fsrs)
    expect(restored.due).toBeInstanceOf(Date)
    expect(restored.due.getTime()).toBe(updated.fsrs.due)
    expect(restored.last_review).toBeInstanceOf(Date)
    expect(serializeFsrsCard(restored)).toEqual(updated.fsrs)
  })

  it('applies custom requestRetention and maximumInterval settings', () => {
    const now = 1700000000000
    const base = createInitialCardState(now)

    const highRetention = applyReviewGrade(
      base,
      'easy',
      { requestRetention: 0.97, maximumInterval: 36500 },
      now,
      false
    )
    const lowRetention = applyReviewGrade(
      base,
      'easy',
      { requestRetention: 0.75, maximumInterval: 36500 },
      now,
      false
    )
    expect(highRetention.fsrs.scheduled_days).toBeLessThanOrEqual(
      lowRetention.fsrs.scheduled_days
    )

    const capped = applyReviewGrade(
      base,
      'easy',
      { requestRetention: 0.75, maximumInterval: 2 },
      now,
      false
    )
    expect(capped.fsrs.scheduled_days).toBeLessThanOrEqual(2)
  })

  it('maps 4-tier grades to FSRS Rating values', () => {
    expect(gradeToFsrsRating('easy')).toBe(Rating.Easy)
    expect(gradeToFsrsRating('good')).toBe(Rating.Good)
    expect(gradeToFsrsRating('hard')).toBe(Rating.Hard)
    expect(gradeToFsrsRating('again')).toBe(Rating.Again)
  })

  it('implements all stage promotion and demotion branches', () => {
    // Recognition: 3 consecutive goods -> spelling
    let s = nextStageAndStreak('recognition', 0, 'good')
    expect(s).toEqual({ stage: 'recognition', streak: 1 })
    s = nextStageAndStreak(s.stage, s.streak, 'good')
    expect(s).toEqual({ stage: 'recognition', streak: 2 })
    s = nextStageAndStreak(s.stage, s.streak, 'good')
    expect(s).toEqual({ stage: 'spelling', streak: 3 })

    // Recognition: hard / again resets streak to 0
    expect(nextStageAndStreak('recognition', 2, 'hard')).toEqual({
      stage: 'recognition',
      streak: 0
    })
    expect(nextStageAndStreak('recognition', 2, 'again')).toEqual({
      stage: 'recognition',
      streak: 0
    })

    // Spelling: easy, good, or hard stays in stage 2
    expect(nextStageAndStreak('spelling', 3, 'easy')).toEqual({
      stage: 'spelling',
      streak: 3
    })
    expect(nextStageAndStreak('spelling', 3, 'good')).toEqual({
      stage: 'spelling',
      streak: 3
    })
    expect(nextStageAndStreak('spelling', 3, 'hard')).toEqual({
      stage: 'spelling',
      streak: 3
    })

    // Spelling: again demotes to recognition with streak = 1 (2 more goods re-promote)
    let demoted = nextStageAndStreak('spelling', 3, 'again')
    expect(demoted).toEqual({ stage: 'recognition', streak: 1 })
    demoted = nextStageAndStreak(demoted.stage, demoted.streak, 'good')
    expect(demoted).toEqual({ stage: 'recognition', streak: 2 })
    demoted = nextStageAndStreak(demoted.stage, demoted.streak, 'good')
    expect(demoted).toEqual({ stage: 'spelling', streak: 3 })
  })

  it('checks spelling with case-insensitivity, curly apostrophe, and trimmed whitespace', () => {
    const res = checkSpelling(["  Don’t ", '  UP  '], ["don't", 'up'])
    expect(res.correct).toBe(true)

    const wrong = checkSpelling(['picked', 'down'], ['picked', 'up'])
    expect(wrong.correct).toBe(false)
    expect(wrong.partResults[0].correct).toBe(true)
    expect(wrong.partResults[1].correct).toBe(false)
  })

  it('masks context ranges and definitions for spelling cards and rotates occurrences', () => {
    expect(
      maskContextForSpelling('She picked it up.', [
        [4, 10],
        [14, 16]
      ])
    ).toBe('She ____ it ____.')

    expect(
      maskDefinitionForSpelling('To pick something up quickly.', 'pick up', ['picked', 'up'])
    ).toBe('To ____ something ____ quickly.')

    const occs: Occurrence[] = [
      {
        id: 'o1',
        context: 'c1',
        ranges: [[0, 2]],
        surface: ['c1'],
        spellingParts: ['c1'],
        source: { kind: 'manual' },
        note: '',
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'o2',
        context: 'c2',
        ranges: [[0, 2]],
        surface: ['c2'],
        spellingParts: ['c2'],
        source: { kind: 'manual' },
        note: '',
        createdAt: 2,
        updatedAt: 2
      }
    ]
    const next = pickNextOccurrence(occs, 'o1', () => 0)
    expect(next?.id).toBe('o2')
  })

  it('extracts deduplicated Jyutping and masks contiguous Cantonese contexts for stage 2 hints', () => {
    const yueEntry = makeEntry('尾班車', 'wb-yue', 0, 1000)
    yueEntry.lang = 'yue'
    yueEntry.dict = {
      source: 'wordshk',
      fetchedAt: 1000,
      headword: '尾班車',
      items: [
        {
          entryId: 'whk:1',
          hw: '尾班車',
          fl: '名詞',
          ipa: 'mei5 baan1 ce1',
          defs: ['the last scheduled train']
        },
        {
          entryId: 'whk:1:1',
          hw: '尾班車',
          fl: '名詞',
          ipa: 'mei5 baan1 ce1 / mei5 baan1 ce1',
          defs: ['the last batch']
        }
      ]
    }
    expect(getEntryJyutping(yueEntry)).toBe('mei5 baan1 ce1')

    expect(maskContextForSpelling('啱啱趕上咗尾班車。', [[5, 8]])).toBe(
      '啱啱趕上咗____。'
    )
    expect(
      maskContextForSpelling('啱啱趕上咗尾班車。', [
        [5, 6],
        [6, 7],
        [7, 8]
      ])
    ).toBe('啱啱趕上咗____。')
  })
})
