import { signal } from '@preact/signals'

export type Route =
  | { page: 'home' }
  | { page: 'add' }
  | { page: 'wordbook'; wordbookId: string } // 'all' or specific id
  | { page: 'entry'; entryId: string }
  | { page: 'review'; wordbookId?: string }
  | { page: 'settings' }

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#/, '') || '/'
  const [pathPart, queryPart] = cleaned.split('?')
  const path = pathPart.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(queryPart ?? '')

  if (path === '/' || path === '/wordbooks') {
    return { page: 'home' }
  }
  if (path === '/add') {
    return { page: 'add' }
  }
  if (path === '/settings') {
    return { page: 'settings' }
  }
  if (path === '/review') {
    const wb = params.get('wordbook') || undefined
    return { page: 'review', wordbookId: wb }
  }
  const wbMatch = path.match(/^\/wordbooks\/([^/]+)$/)
  if (wbMatch) {
    return { page: 'wordbook', wordbookId: decodeURIComponent(wbMatch[1]) }
  }
  const entryMatch = path.match(/^\/entries\/([^/]+)$/)
  if (entryMatch) {
    return { page: 'entry', entryId: decodeURIComponent(entryMatch[1]) }
  }
  return { page: 'home' }
}

export const currentRoute = signal<Route>(
  typeof window !== 'undefined' ? parseHash(window.location.hash) : { page: 'home' }
)

export function navigate(hashPath: string): void {
  const normalized = hashPath.startsWith('#') ? hashPath : `#${hashPath}`
  if (window.location.hash === normalized) {
    currentRoute.value = parseHash(normalized)
  } else {
    window.location.hash = normalized
  }
}

export function initRouter(): () => void {
  const onHashChange = () => {
    currentRoute.value = parseHash(window.location.hash)
    window.scrollTo(0, 0)
  }
  window.addEventListener('hashchange', onHashChange)
  currentRoute.value = parseHash(window.location.hash)
  return () => window.removeEventListener('hashchange', onHashChange)
}
