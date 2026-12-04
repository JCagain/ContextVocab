export const TOKEN_REGEX = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g

export interface TokenSegment {
  type: 'token'
  index: number
  text: string
  start: number
  end: number
}

export interface TextSegment {
  type: 'text'
  text: string
  start: number
  end: number
}

export type ContextSegment = TokenSegment | TextSegment

export interface TokenSelectionResult {
  ranges: [number, number][]
  surface: string[]
  spellingParts: string[]
  query: string
  preview: string
}

/**
 * 统一换行为 \n，去除首尾空行，保留段内换行与内容。
 */
export function normalizeContext(raw: string): string {
  const unified = raw.replace(/\r\n?/g, '\n')
  const lines = unified.split('\n')
  let start = 0
  while (start < lines.length && lines[start].trim() === '') {
    start++
  }
  let end = lines.length - 1
  while (end >= start && lines[end].trim() === '') {
    end--
  }
  if (start > end) {
    return ''
  }
  return lines.slice(start, end + 1).join('\n')
}

/**
 * 按英文词元规则切分上下文，保留所有数字、标点、空白与换行符。
 */
export function tokenizeContext(context: string): ContextSegment[] {
  const segments: ContextSegment[] = []
  const regex = new RegExp(TOKEN_REGEX.source, 'g')
  let lastIndex = 0
  let tokenIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(context)) !== null) {
    const start = match.index
    const end = start + match[0].length
    if (start > lastIndex) {
      segments.push({
        type: 'text',
        text: context.slice(lastIndex, start),
        start: lastIndex,
        end: start
      })
    }
    segments.push({
      type: 'token',
      index: tokenIndex++,
      text: match[0],
      start,
      end
    })
    lastIndex = end
  }

  if (lastIndex < context.length) {
    segments.push({
      type: 'text',
      text: context.slice(lastIndex),
      start: lastIndex,
      end: context.length
    })
  }

  return segments
}

export function extractTokens(segments: ContextSegment[]): TokenSegment[] {
  const tokens: TokenSegment[] = []
  for (const seg of segments) {
    if (seg.type === 'token') {
      tokens.push(seg)
    }
  }
  return tokens
}

/**
 * 判断两个按位置排序的选中词元在原文中是否连续（中间无未选词元，且仅含空白或换行）。
 */
export function areTokensContiguous(
  context: string,
  prev: TokenSegment,
  curr: TokenSegment
): boolean {
  if (curr.index !== prev.index + 1) {
    return false
  }
  const between = context.slice(prev.end, curr.start)
  return between.length === 0 || /^\s+$/.test(between)
}

/**
 * 根据上下文和选中的 ranges，生成默认拼写分段 spellingParts。
 * 连续词元拼成一段（空格连接），不连续处拆段。
 */
export function buildSpellingPartsFromRanges(
  context: string,
  ranges: [number, number][],
  surface?: string[]
): string[] {
  if (ranges.length === 0) return []
  const sorted = ranges
    .map((r, i) => ({
      start: r[0],
      end: r[1],
      word: surface && surface[i] !== undefined ? surface[i] : context.slice(r[0], r[1])
    }))
    .sort((a, b) => a.start - b.start)

  const groups: string[][] = [[sorted[0].word]]
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]
    const curr = sorted[i]
    const between = context.slice(prev.end, curr.start)
    if (between.length === 0 || /^\s+$/.test(between)) {
      groups[groups.length - 1].push(curr.word)
    } else {
      groups.push([curr.word])
    }
  }
  return groups.map((g) => g.join(' '))
}

/**
 * 根据选中词元下标集合生成 ranges、surface、spellingParts、query 与操作条预览文本。
 */
export function buildSelectionFromTokens(
  context: string,
  tokens: TokenSegment[],
  selectedIndices: number[]
): TokenSelectionResult {
  const uniqueSorted = Array.from(new Set(selectedIndices))
    .filter((idx) => idx >= 0 && idx < tokens.length)
    .sort((a, b) => a - b)

  if (uniqueSorted.length === 0) {
    return {
      ranges: [],
      surface: [],
      spellingParts: [],
      query: '',
      preview: ''
    }
  }

  const chosen = uniqueSorted.map((idx) => tokens[idx])
  const ranges: [number, number][] = chosen.map((t) => [t.start, t.end])
  const surface: string[] = chosen.map((t) => t.text)

  const groups: string[][] = [[chosen[0].text]]
  for (let i = 1; i < chosen.length; i++) {
    if (areTokensContiguous(context, chosen[i - 1], chosen[i])) {
      groups[groups.length - 1].push(chosen[i].text)
    } else {
      groups.push([chosen[i].text])
    }
  }

  const spellingParts = groups.map((g) => g.join(' '))
  const query = surface.join(' ').toLowerCase()
  const preview = spellingParts.join(' … ')

  return {
    ranges,
    surface,
    spellingParts,
    query,
    preview
  }
}
