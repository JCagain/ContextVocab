export interface WordshkParsedHeadword {
  hw: string
  readings: string[]
}

export interface WordshkParsedSense {
  posTags: string[]
  labelTags: string[]
  eng: string
  eg: [string, string] | null
}

export interface WordshkParsedEntry {
  id: number
  headwords: WordshkParsedHeadword[]
  variants: string[]
  unreviewed: boolean
  senses: WordshkParsedSense[]
}

export function parseCsv(raw: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let inQuotes = false

  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (inQuotes) {
      if (c === '"') {
        if (raw[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += c
      }
    } else if (c === '"') {
      inQuotes = true
    } else if (c === ',') {
      row.push(cur)
      cur = ''
    } else if (c === '\n') {
      row.push(cur)
      rows.push(row)
      row = []
      cur = ''
    } else if (c !== '\r') {
      cur += c
    }
  }

  if (cur.length > 0 || row.length > 0) {
    row.push(cur)
    rows.push(row)
  }

  return rows
}

export function cleanCrossRefs(text: string): string {
  return text.replace(/#(?=[\p{Script=Han}A-Za-z])/gu, '').trim()
}

export function parseHeadwordsCol(col: string): WordshkParsedHeadword[] {
  const result: WordshkParsedHeadword[] = []
  const parts = col.split(',')
  for (const part of parts) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const segments = trimmed.split(':')
    const hw = (segments[0] ?? '').trim()
    if (!hw) continue
    const seen = new Set<string>()
    const readings: string[] = []
    for (let i = 1; i < segments.length; i++) {
      const r = segments[i].trim().replace(/\s+/g, ' ')
      if (r && !seen.has(r)) {
        seen.add(r)
        readings.push(r)
      }
    }
    result.push({ hw, readings })
  }
  return result
}

export function parseVariantsCol(col: string): string[] {
  if (!col) return []
  return col
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
}

export function parseBodyDsl(body: string): WordshkParsedSense[] {
  const blocks = body.split(/\r?\n----\r?\n/)
  const senses: WordshkParsedSense[] = []
  let inheritedPos: string[] = []
  let inheritedLabels: string[] = []

  for (let idx = 0; idx < blocks.length; idx++) {
    const block = blocks[idx]
    const parts = block.split(/<eg>\r?\n?/)
    const expPart = parts[0] ?? ''

    const explicitPos: string[] = []
    for (const m of expPart.matchAll(/\(pos:([^)]+)\)/g)) {
      const tag = m[1].trim()
      if (tag && !explicitPos.includes(tag)) explicitPos.push(tag)
    }

    const explicitLabels: string[] = []
    for (const m of expPart.matchAll(/\(label:([^)]+)\)/g)) {
      const tag = m[1].trim()
      if (tag && !explicitLabels.includes(tag)) explicitLabels.push(tag)
    }

    if (idx === 0) {
      inheritedPos = explicitPos
      inheritedLabels = explicitLabels
    }

    const posTags = explicitPos.length > 0 ? explicitPos : inheritedPos
    const labelTags =
      explicitLabels.length > 0
        ? explicitLabels
        : idx > 0 && explicitPos.length === 0
          ? inheritedLabels
          : []

    const engLines: string[] = []
    for (const m of expPart.matchAll(/^eng:(.+)$/gm)) {
      const cleaned = cleanCrossRefs(m[1])
      if (cleaned) engLines.push(cleaned)
    }

    if (engLines.length === 0) continue

    let eg: [string, string] | null = null
    for (let i = 1; i < parts.length; i++) {
      const egBlock = parts[i]
      const yueMatch = egBlock.match(/^yue:(.+)$/m)
      const engMatch = egBlock.match(/^eng:(.+)$/m)
      const egYue = yueMatch ? cleanCrossRefs(yueMatch[1]) : ''
      const egEng = engMatch ? cleanCrossRefs(engMatch[1]) : ''
      if (egYue && egEng) {
        eg = [egYue, egEng]
        break
      }
    }

    senses.push({
      posTags,
      labelTags,
      eng: engLines.join('; '),
      eg
    })
  }

  return senses
}

export function parseWordshkCsvRow(row: string[]): WordshkParsedEntry | null {
  if (row.length < 5) return null
  const id = Number(row[0])
  if (!Number.isInteger(id) || id <= 0) return null

  const bodyCol = row[2] ?? ''
  if (!bodyCol || bodyCol.includes('NO DATA')) return null

  const headwords = parseHeadwordsCol(row[1] ?? '')
  if (headwords.length === 0) return null

  const senses = parseBodyDsl(bodyCol)
  if (senses.length === 0) return null

  const variants = parseVariantsCol(row[3] ?? '')
  const unreviewed = (row[4] ?? '').trim() !== 'OK'

  return {
    id,
    headwords,
    variants,
    unreviewed,
    senses
  }
}
