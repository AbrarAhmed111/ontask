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

// The copy first, when there is one: the installed app then opens at once instead
// of after the server's answer, which replaces the copy for the next time. The
// lists in it are read by the page itself, so they are never older for it.
async function openPage(event, url) {
  if (isKept(url.pathname) && !url.search) {
    const kept = await keptPage(url.pathname)
    if (kept) {
      event.waitUntil(renewPage(event.request, url.pathname))
      return kept
    }
  }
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

// Only with everything it loads: what an older version of OnTask used is no
// longer on the server.
async function keptPage(path) {
  const pages = await caches.open(PAGES)
  const page = await pages.match(path)
  if (!page) return undefined
  const there = await keptFiles()
  const wanted = filesOf(await page.clone().text())
  return wanted.every(file => there.has(file)) ? page : undefined
}

// One list: looking up each file by itself takes longer than the server does.
async function keptFiles() {
  const keys = await (await caches.open(FILES)).keys()
  return new Set(keys.map(key => new URL(key.url).pathname))
}

async function renewPage(request, path) {
  try {
    const response = await fetch(request)
    if (response.ok && !response.redirected) await storePage(path, response)
    // Sent elsewhere: signed out, or no longer allowed in.
    else if (response.redirected || response.type === 'opaqueredirect')
      await (await caches.open(PAGES)).delete(path)
  } catch {
    // Offline: the copy stays.
  }
}

async function fileFirst(event, request, options) {
  const files = await caches.open(FILES)
  // By its exact address first, which is a lot faster.
  const kept =
    (await files.match(request)) ||
    (options && (await files.match(request, options)))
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
  // A new version of OnTask: the other copies are of the old one, and going from
  // one version to the other loads the whole page each time.
  const old = await pages.match(path)
  if (old && versionOf(await old.text()) !== versionOf(html))
    await Promise.all((await pages.keys()).map(key => pages.delete(key)))
  await pages.delete(path)
  await pages.put(path, response)
  await trim(pages, MAX_PAGES)
  await keepFilesOf(html)
}

// Next writes the name of the build into every page.
const versionOf = html => (/\\"b\\":\\"([^"\\]+)/.exec(html) || [])[1]

const filesOf = html => [
  ...new Set(
    (html.match(/static\/(?:chunks|css|media)\/[^"'\\\s<>)?]+/g) || []).map(
      name => `/_next/${name}`,
    ),
  ),
]

// What the page loads at the start. The first visit loads these before this
// worker is there to see it.
async function keepFilesOf(html) {
  const files = await caches.open(FILES)
  const there = await keptFiles()
  await Promise.all(
    filesOf(html).map(async path => {
      try {
        if (there.has(path)) return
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
