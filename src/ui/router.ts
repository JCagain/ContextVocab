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

export function navigate(hashPath: string): void {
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
