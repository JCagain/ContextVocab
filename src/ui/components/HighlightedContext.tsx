import type { VNode } from 'preact'

interface HighlightedContextProps {
  context: string
  ranges: [number, number][]
}

export function HighlightedContext({ context, ranges }: HighlightedContextProps) {
  if (!ranges || ranges.length === 0) {
    return <span style="white-space: pre-wrap">{context}</span>
  }
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const nodes: (string | VNode)[] = []
  let cursor = 0

  sorted.forEach(([start, end], idx) => {
    const safeStart = Math.max(cursor, Math.min(start, context.length))
    const safeEnd = Math.max(safeStart, Math.min(end, context.length))
    if (safeStart > cursor) {
      nodes.push(context.slice(cursor, safeStart))
    }
    if (safeEnd > safeStart) {
      nodes.push(
        <mark key={idx} class="context-highlight">
          {context.slice(safeStart, safeEnd)}
        </mark>
      )
    }
    cursor = safeEnd
  })

  if (cursor < context.length) {
    nodes.push(context.slice(cursor))
  }

  return <span style="white-space: pre-wrap">{nodes}</span>
}
