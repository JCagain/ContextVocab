import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import OpenCC from 'opencc-js'
import { parseCsv, parseWordshkCsvRow } from '../src/dict/wordshkParser.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'public', 'dict')
const SHARDS_DIR = path.join(OUT_DIR, 'shards')
const SHARD_COUNT = 32

function findLatestAllCsvGz() {
  const files = fs
    .readdirSync(ROOT)
    .filter((f) => /^all-\d+\.csv\.gz$/.test(f))
    .sort()
  if (files.length === 0) {
    throw new Error('No all-*.csv.gz file found in repository root.')
  }
  return path.join(ROOT, files[files.length - 1])
}

function addToMapSet(map, key, val) {
  let set = map.get(key)
  if (!set) {
    set = new Set()
    map.set(key, set)
  }
  set.add(val)
}

function main() {
  const archivePath = findLatestAllCsvGz()
  console.log(`Reading ${path.basename(archivePath)}...`)
  const rawCsv = zlib.gunzipSync(fs.readFileSync(archivePath)).toString('utf8')
  const rows = parseCsv(rawCsv)

  const hkToCn = OpenCC.Converter({ from: 'hk', to: 'cn' })

  const hwMap = new Map() // string -> Set<number>
  const jpMap = new Map() // string -> Set<string> (canonical primary hw)
  const shards = Array.from({ length: SHARD_COUNT }, () => ({}))

  // Track character-level simp -> trad frequency for compact 1-to-1 s2t table
  const charFreq = new Map() // simpChar -> Map<tradChar, count>
  const simpCandidates = [] // { simp, trad, id }

  let entryCount = 0
  let maxWordLen = 1

  for (let i = 2; i < rows.length; i++) {
    const entry = parseWordshkCsvRow(rows[i])
    if (!entry) continue

    entryCount++
    const primaryHw = entry.headwords[0].hw
    const shardId = entry.id & (SHARD_COUNT - 1)

    shards[shardId][String(entry.id)] = [
      entry.headwords.map((h) => [h.hw, h.readings]),
      entry.unreviewed ? 1 : 0,
      entry.senses.map((s) => [s.posTags, s.labelTags, s.eng, s.eg])
    ]

    const allForms = new Set()
    for (const h of entry.headwords) {
      allForms.add(h.hw)
      for (const r of h.readings) {
        const normR = r.trim().toLowerCase().replace(/\s+/g, ' ')
        if (normR) {
          addToMapSet(jpMap, normR, primaryHw)
        }
      }
    }
    for (const v of entry.variants) {
      allForms.add(v)
    }

    for (const form of allForms) {
      addToMapSet(hwMap, form, entry.id)
      const cpLen = Array.from(form).length
      if (cpLen > maxWordLen && cpLen <= 16) {
        maxWordLen = cpLen
      }

      const simp = hkToCn(form)
      if (simp !== form) {
        const tradCps = Array.from(form)
        const simpCps = Array.from(simp)
        if (tradCps.length === simpCps.length) {
          for (let k = 0; k < tradCps.length; k++) {
            const sc = simpCps[k]
            const tc = tradCps[k]
            if (sc !== tc) {
              let inner = charFreq.get(sc)
              if (!inner) {
                inner = new Map()
                charFreq.set(sc, inner)
              }
              inner.set(tc, (inner.get(tc) ?? 0) + 1)
            }
          }
        }
        simpCandidates.push({ simp, trad: form, id: entry.id })
      }
    }
  }

  // Build optimal 1-to-1 s2t character mapping (most frequent Traditional char per Simplified char)
  const s2tCharObj = new Map()
  let simpCharsStr = ''
  let tradCharsStr = ''
  for (const [sc, counts] of charFreq.entries()) {
    let bestTrad = ''
    let bestCount = -1
    for (const [tc, cnt] of counts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt
        bestTrad = tc
      }
    }
    if (bestTrad && sc !== bestTrad) {
      s2tCharObj.set(sc, bestTrad)
      simpCharsStr += sc
      tradCharsStr += bestTrad
    }
  }

  const charNormalize = (str) => {
    let out = ''
    for (const ch of str) {
      out += s2tCharObj.get(ch) ?? ch
    }
    return out
  }

  // Add fallback Simplified aliases whenever char-by-char mapping doesn't recover the exact entry
  let simpAliasCount = 0
  for (const { simp, id } of simpCandidates) {
    const mapped = charNormalize(simp)
    const mappedIds = hwMap.get(mapped)
    if (!mappedIds || !mappedIds.has(id)) {
      addToMapSet(hwMap, simp, id)
      simpAliasCount++
    }
  }

  // Convert Maps to compact plain objects (single scalar when length === 1)
  const hwObj = {}
  for (const [k, set] of hwMap.entries()) {
    const arr = Array.from(set)
    hwObj[k] = arr.length === 1 ? arr[0] : arr
  }

  const jpObj = {}
  for (const [k, set] of jpMap.entries()) {
    const arr = Array.from(set)
    jpObj[k] = arr.length === 1 ? arr[0] : arr
  }

  fs.rmSync(SHARDS_DIR, { recursive: true, force: true })
  fs.mkdirSync(SHARDS_DIR, { recursive: true })

  const indexData = {
    version: 2,
    entryCount,
    maxWordLen,
    s2t: [simpCharsStr, tradCharsStr],
    hw: hwObj
  }
  const indexJson = JSON.stringify(indexData)
  const indexPath = path.join(OUT_DIR, 'wordshk-index.json')
  fs.writeFileSync(indexPath, indexJson, 'utf8')
  const indexGz = zlib.gzipSync(indexJson)

  const jpJson = JSON.stringify(jpObj)
  const jpPath = path.join(OUT_DIR, 'wordshk-jp.json')
  fs.writeFileSync(jpPath, jpJson, 'utf8')
  const jpGz = zlib.gzipSync(jpJson)

  let totalShardBytes = 0
  let totalShardGz = 0
  for (let s = 0; s < SHARD_COUNT; s++) {
    const shardName = `${String(s).padStart(2, '0')}.json`
    const shardJson = JSON.stringify(shards[s])
    totalShardBytes += shardJson.length
    totalShardGz += zlib.gzipSync(shardJson).length
    fs.writeFileSync(path.join(SHARDS_DIR, shardName), shardJson, 'utf8')
  }

  console.log(`Compiled ${entryCount} entries (maxWordLen=${maxWordLen}, s2tChars=${Array.from(simpCharsStr).length}, simpAliases=${simpAliasCount})`)
  console.log(
    `Index: ${(indexJson.length / 1024).toFixed(1)} KB raw / ${(indexGz.length / 1024).toFixed(1)} KB gzip`
  )
  console.log(
    `Jyutping Index: ${(jpJson.length / 1024).toFixed(1)} KB raw / ${(jpGz.length / 1024).toFixed(1)} KB gzip`
  )
  console.log(
    `Shards (${SHARD_COUNT}): ${(totalShardBytes / 1024 / 1024).toFixed(2)} MB raw / ${(totalShardGz / 1024 / 1024).toFixed(2)} MB gzip`
  )
}

main()
