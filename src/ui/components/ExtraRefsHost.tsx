import type { ComponentChildren } from 'preact'
import type { Occurrence } from '../../core/types'

export interface ExtraRefsHostProps {
  occurrence: Occurrence
  renderExtraRefs?: (occurrence: Occurrence) => ComponentChildren
}

export function ExtraRefsHost({
  occurrence,
  renderExtraRefs
}: ExtraRefsHostProps) {
  if (occurrence.source.kind !== 'external' || !renderExtraRefs) {
    return null
  }
  const content = renderExtraRefs(occurrence)
  if (content === null || content === undefined || content === false) {
    return null
  }
  return <>{content}</>
}
