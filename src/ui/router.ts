import { signal } from '@preact/signals'
import { readEntryListView, type EntryListView } from './entryList'
import type { ReviewQueueMode } from '../core/review'

export type Route =
  | { page: 'home' }
  | { page: 'add' }
  | { page: 'wordbook'; wordbookId: string; list?: EntryListView }
  | { page: 'entry'; entryId: string; list?: EntryListView }
  | { page: 'review'; wordbookId?: string; mode?: ReviewQueueMode }
  | { page: 'settings' }

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#/, '') || '/'
  const [pathPart, queryPart] = cleaned.split('?')
  const path = pathPart.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(queryPart ?? '')

  if (path === '/' || path === '/add') {
    return { page: 'add' }
  }
  if (path === '/wordbooks') {
    return { page: 'home' }
  }
  if (path === '/settings') {
    return { page: 'settings' }
  }
  if (path === '/review') {
    const wb = params.get('wordbook') || undefined
    const mode = params.get('mode')
    return { page: 'review', wordbookId: wb, ...(mode === 'new' || mode === 'due' ? { mode } : {}) }
  }
  const wbMatch = path.match(/^\/wordbooks\/([^/]+)$/)
  if (wbMatch) {
    const wordbookId = decodeURIComponent(wbMatch[1])
    return { page: 'wordbook', wordbookId, ...(params.size ? { list: readEntryListView(params, wordbookId) } : {}) }
  }
  const entryMatch = path.match(/^\/entries\/([^/]+)$/)
  if (entryMatch) {
    const from = params.get('from')
    return { page: 'entry', entryId: decodeURIComponent(entryMatch[1]), ...(from ? { list: readEntryListView(params, from) } : {}) }
  }
  return { page: 'add' }
}

export const currentRoute = signal<Route>(
  typeof window !== 'undefined' ? parseHash(window.location.hash) : { page: 'add' }
)

let customNavigateFn: ((vocabPath: string, route: Route) => void) | null = null

export function setCustomNavigate(
  fn: ((vocabPath: string, route: Route) => void) | null
): void {
  customNavigateFn = fn
}

export function navigate(hashPath: string, options?: { replaceCurrentPath?: string }): void {
  const withoutHash = hashPath.startsWith('#') ? hashPath.slice(1) : hashPath
  const vocabPath = withoutHash.startsWith('/') ? withoutHash : `/${withoutHash}`
  const parsedRoute = parseHash(`#${vocabPath}`)
  if (customNavigateFn) {
    currentRoute.value = parsedRoute
    customNavigateFn(vocabPath, parsedRoute)
    return
  }
  const normalized = `#${vocabPath}`
  if (typeof window === 'undefined') {
    currentRoute.value = parsedRoute
    return
  }
  if (options?.replaceCurrentPath) {
    window.history.replaceState(window.history.state, '', '#' + options.replaceCurrentPath)
  }
  if (window.location.hash === normalized) {
    currentRoute.value = parsedRoute
  } else {
    window.location.hash = normalized
  }
}

export function initRouter(): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  const onHashChange = () => {
    currentRoute.value = parseHash(window.location.hash)
    window.scrollTo(0, 0)
  }
  window.addEventListener('hashchange', onHashChange)
  currentRoute.value = parseHash(window.location.hash)
  return () => window.removeEventListener('hashchange', onHashChange)
}
