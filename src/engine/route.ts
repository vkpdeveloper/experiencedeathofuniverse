import { useSyncExternalStore } from 'react'

// Hash routes: "" = observatory, "#/menu", "#/<scenario-id>?t=0.4&seed=7&paused=1".

export type Route = { path: string; params: URLSearchParams }

function parse(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '')
  const [path, query = ''] = raw.split('?')
  return { path, params: new URLSearchParams(query) }
}

let current = parse()
const subscribe = (notify: () => void) => {
  const onChange = () => {
    current = parse()
    notify()
  }
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export const useRoute = () => useSyncExternalStore(subscribe, () => current)

export const navigate = (path: string) => {
  window.location.hash = `/${path}`
}

/**
 * Seed for this visit: `seed` in the URL, else random. Fixed per page load so
 * remounts keep the same place in space.
 */
export const sessionSeed = (() => {
  const fromUrl = Number(parse().params.get('seed'))
  return Number.isFinite(fromUrl) && fromUrl > 0
    ? Math.floor(fromUrl)
    : Math.floor(Math.random() * 2 ** 31) + 1
})()
