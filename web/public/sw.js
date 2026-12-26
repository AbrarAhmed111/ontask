// OnTask's service worker: push alerts, and pages that open without a
// connection. Registered by src/components/alerts/AppBridge.tsx, in production
// only.
//
// Kept on the device: the pages somebody opened (they hold no data besides a
// workspace's name and colour; the lists come from IndexedDB, see
// src/lib/cache) and the scripts and styles these need. Requests to the
// database never pass through here.

const PAGES = 'ontask-pages-v1'
const FILES = 'ontask-files-v1'
const MAX_PAGES = 40
const MAX_FILES = 500
const PAGE_FRESH_MS = 12 * 60 * 60 * 1000
const OFFLINE_PAGE = '/offline.html'
const START_PAGE = '/workspaces'

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(FILES)
      .then(cache => cache.addAll([OFFLINE_PAGE, '/icons/icon-192.png']))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(names =>
        Promise.all(
          names
            .filter(
              name =>
                name.startsWith('ontask-') && name !== PAGES && name !== FILES,
            )
            .map(name => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

// ── pages and files ─────────────────────────────────────────────────────────
const isKept = path =>
  path === START_PAGE ||
  path.startsWith('/workspaces/') ||
  path.startsWith('/projects/')

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') event.respondWith(openPage(event, url))
  // Their names change with their content, so a copy never gets old.
  else if (url.pathname.startsWith('/_next/static/'))
    event.respondWith(fileFirst(event, request, { ignoreSearch: true }))
  // Pictures that are part of the app, some resized by Next.
  else if (
    url.pathname.startsWith('/icons/') ||
    (url.pathname === '/_next/image' &&
      (url.searchParams.get('url') || '').startsWith('/_next/static/'))
  )
    event.respondWith(fileFirst(event, request))
})

async function openPage(event, url) {
  try {
    const response = await fetch(event.request)
    // Without its search part: that page opens for any of them.
    if (response.ok && isKept(url.pathname) && !url.search)
      event.waitUntil(storePage(url.pathname, response.clone()))
    return response
  } catch {
    const pages = await caches.open(PAGES)
    return (
      (isKept(url.pathname) && (await pages.match(url.pathname))) ||
      (await caches.match(OFFLINE_PAGE)) ||
      Response.error()
    )
  }
}

async function fileFirst(event, request, options) {
  const files = await caches.open(FILES)
  const kept = await files.match(request, options)
  if (kept) return kept
  const response = await fetch(request)
  if (response.ok) event.waitUntil(files.put(request, response.clone()))
  return response
}

// Going from page to page inside OnTask loads no whole page, so the app says
// which ones to keep.
async function keepPage(path) {
  if (!isKept(path)) return
  const pages = await caches.open(PAGES)
  const kept = await pages.match(path)
  const age = kept ? Date.now() - Date.parse(kept.headers.get('date')) : NaN
  if (age < PAGE_FRESH_MS) return
  try {
    const response = await fetch(path, { credentials: 'same-origin' })
    // Sent elsewhere: signed out, or no longer allowed in.
    if (response.ok && !response.redirected) await storePage(path, response)
  } catch {
    // Offline: the next visit keeps it.
  }
}

async function storePage(path, response) {
  const pages = await caches.open(PAGES)
  const html = await response.clone().text()
  await pages.delete(path)
  await pages.put(path, response)
  await trim(pages, MAX_PAGES)
  await keepFilesOf(html)
}

// What the page loads at the start. The first visit loads these before this
// worker is there to see it.
async function keepFilesOf(html) {
  const files = await caches.open(FILES)
  const names =
    html.match(/static\/(?:chunks|css|media)\/[^"'\\\s<>)?]+/g) || []
  await Promise.all(
    [...new Set(names)].map(async name => {
      const path = `/_next/${name}`
      try {
        if (await files.match(path, { ignoreSearch: true })) return
        const response = await fetch(path)
        if (response.ok) await files.put(path, response)
      } catch {
        // The page still opens if only this one is missing.
      }
    }),
  )
  await trim(files, MAX_FILES)
}

// Oldest first; what every page falls back to stays.
async function trim(cache, max) {
  const keys = await cache.keys()
  const removable = keys.filter(
    key => new URL(key.url).pathname !== OFFLINE_PAGE,
  )
  await Promise.all(
    removable
      .slice(0, Math.max(0, keys.length - max))
      .map(key => cache.delete(key)),
  )
}

self.addEventListener('message', event => {
  const message = event.data || {}
  if (message.type === 'keep' && typeof message.path === 'string')
    event.waitUntil(Promise.all([keepPage(START_PAGE), keepPage(message.path)]))
})

// ── push ────────────────────────────────────────────────────────────────────
// Safari takes the permission away from a site that shows nothing for a push.
const ALWAYS_SHOWS = !/chrome|chromium|android|firefox|edg/i.test(
  self.navigator.userAgent,
)

self.addEventListener('push', event => {
  let alert = {}
  try {
    alert = event.data ? event.data.json() : {}
  } catch {
    // Shown without its words rather than not at all.
  }
  event.waitUntil(showAlert(alert))
})

async function showAlert(alert) {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  })
  if (Number.isInteger(alert.unread)) await showCount(alert.unread)
  // Whoever looks at a workspace sees it there. Other pages have no bell.
  const inFront = windows.some(
    client =>
      client.focused &&
      client.visibilityState === 'visible' &&
      new URL(client.url).pathname.startsWith('/workspaces/'),
  )
  if (inFront && !alert.urgent && !ALWAYS_SHOWS) return
  await self.registration.showNotification(alert.title || 'OnTask', {
    body:
      alert.body || (alert.title ? '' : 'Something new is waiting for you.'),
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    ...(alert.tag ? { tag: alert.tag, renotify: true } : {}),
    requireInteraction: alert.sticky === true,
    data: { id: alert.id, href: alert.href },
  })
}

// The number on the app's icon. The open app corrects it: lib/alerts/badge.ts.
async function showCount(count) {
  try {
    await self.navigator.setAppBadge?.(count)
  } catch {
    // Not installed, or numbers are switched off.
  }
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(openAlert(event.notification.data || {}))
})

async function openAlert({ id, href }) {
  const target = new URL(href || START_PAGE, self.location.origin)
  if (target.origin !== self.location.origin) return
  const path = target.pathname + target.search
  const windows = await self.clients.matchAll({ type: 'window' })
  const client =
    windows.find(window => window.visibilityState === 'visible') || windows[0]
  if (client) {
    try {
      await client.focus()
      client.postMessage({ type: 'open', path, id })
      return
    } catch {
      // It closed in the meantime.
    }
  }
  await self.clients.openWindow(
    id ? `${path}#read=${encodeURIComponent(id)}` : path,
  )
}
