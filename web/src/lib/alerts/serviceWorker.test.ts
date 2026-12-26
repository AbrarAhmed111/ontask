import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// public/sw.js, run against stand-ins for what a browser gives it.

const ORIGIN = 'https://ontask.test'
const source = readFileSync(path.resolve('public/sw.js'), 'utf8')

type Handler = (event: Record<string, unknown>) => void

class FakeCache {
  entries = new Map<string, Response>()
  private find(request: string | Request, ignoreSearch = false) {
    const url = new URL(
      typeof request === 'string' ? request : request.url,
      ORIGIN,
    )
    const bare = (key: string) => (ignoreSearch ? key.split('?')[0] : key)
    return [...this.entries.keys()].find(key => bare(key) === bare(url.href))
  }
  async match(request: string | Request, options?: { ignoreSearch?: boolean }) {
    const key = this.find(request, options?.ignoreSearch)
    return key ? this.entries.get(key)!.clone() : undefined
  }
  async put(request: string | Request, response: Response) {
    const url = new URL(
      typeof request === 'string' ? request : request.url,
      ORIGIN,
    )
    this.entries.set(url.href, response)
  }
  async delete(request: string | Request) {
    const key = this.find(request)
    return key ? this.entries.delete(key) : false
  }
  async keys() {
    return [...this.entries.keys()].map(url => ({ url }))
  }
  async addAll(paths: string[]) {
    for (const each of paths) await this.put(each, await network(each))
  }
}

let online: boolean
let redirected: Set<string>
let pages: Record<string, string>
let asked: string[]
const network = async (request: string | { url: string }) => {
  const url = new URL(
    typeof request === 'string' ? request : request.url,
    ORIGIN,
  )
  asked.push(url.pathname + url.search)
  if (!online) throw new TypeError('Failed to fetch')
  if (redirected.has(url.pathname))
    return { ok: false, type: 'opaqueredirect' } as Response
  const body = pages[url.pathname]
  return new Response(body ?? 'not found', {
    status: body === undefined ? 404 : 200,
    headers: { date: new Date().toUTCString() },
  })
}

function start(userAgent = 'Mozilla/5.0 Chrome/130 Safari/537.36') {
  const handlers = new Map<string, Handler>()
  const stores = new Map<string, FakeCache>()
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new FakeCache())
      return stores.get(name)!
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (request: string) => {
      for (const store of stores.values()) {
        const hit = await store.match(request)
        if (hit) return hit
      }
      return undefined
    },
  }
  const showNotification = vi.fn(async () => {})
  const openWindow = vi.fn(async () => {})
  const setAppBadge = vi.fn(async () => {})
  const windows: Record<string, unknown>[] = []
  const self = {
    addEventListener: (type: string, handler: Handler) =>
      handlers.set(type, handler),
    skipWaiting: async () => {},
    location: { origin: ORIGIN },
    navigator: { userAgent, setAppBadge },
    registration: { showNotification },
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow,
    },
  }
  new Function('self', 'caches', 'fetch', source)(self, caches, network)

  const fire = async (type: string, event: Record<string, unknown> = {}) => {
    const work: Promise<unknown>[] = []
    let answer: Promise<Response> | undefined
    handlers.get(type)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => work.push(promise),
      respondWith: (promise: Promise<Response>) => (answer = promise),
    })
    const response = await answer
    // A handler may hand in more work while the first is running.
    for (let i = 0; i < work.length; i++) await work[i]
    return response
  }
  const get = (url: string, mode = 'cors', method = 'GET') =>
    fire('fetch', { request: { url: new URL(url, ORIGIN).href, mode, method } })
  return {
    fire,
    get,
    stores,
    showNotification,
    openWindow,
    setAppBadge,
    windows,
  }
}

beforeEach(() => {
  online = true
  redirected = new Set()
  asked = []
  pages = {
    '/offline.html': 'offline page',
    '/icons/icon-192.png': 'icon',
    '/workspaces': 'hub',
    '/workspaces/acme':
      '<script src="/_next/static/chunks/main-1.js"></script><script>self.__next_f.push([1,"static/chunks/app/page-2.js"])</script>',
    '/_next/static/chunks/main-1.js': 'main',
    '/_next/static/chunks/app/page-2.js': 'page',
    '/': 'landing page',
  }
})

describe('pages without a connection', () => {
  it('opens a page that was opened before, with its scripts', async () => {
    const worker = start()
    await worker.fire('install')
    await worker.get('/workspaces/acme', 'navigate')
    online = false

    const page = await worker.get('/workspaces/acme?task=1', 'navigate')
    expect(await page!.text()).toContain('main-1.js')
    for (const file of ['main-1.js', 'app/page-2.js']) {
      const kept = await worker.get(`/_next/static/chunks/${file}`)
      expect(kept!.status).toBe(200)
    }
  })

  it('says so for one that was not', async () => {
    const worker = start()
    await worker.fire('install')
    online = false
    const page = await worker.get('/workspaces/other', 'navigate')
    expect(await page!.text()).toBe('offline page')
  })

  it('opens a kept page at once and renews it for the next time', async () => {
    const worker = start()
    const open = async () =>
      (await worker.get('/workspaces/acme', 'navigate'))!.text()
    await open()
    pages['/workspaces/acme'] = 'newer'
    expect(await open()).toContain('main-1.js')
    expect(await open()).toBe('newer')
  })

  it('asks the server for one with a search, or with a file missing', async () => {
    const worker = start()
    await worker.get('/workspaces/acme', 'navigate')
    pages['/workspaces/acme'] = 'newer'
    const searched = await worker.get('/workspaces/acme?task=1', 'navigate')
    expect(await searched!.text()).toBe('newer')
    await worker.stores
      .get('ontask-files-v1')!
      .delete('/_next/static/chunks/main-1.js')
    const page = await worker.get('/workspaces/acme', 'navigate')
    expect(await page!.text()).toBe('newer')
  })

  it('forgets a page the server no longer lets somebody open', async () => {
    const worker = start()
    await worker.get('/workspaces/acme', 'navigate')
    redirected.add('/workspaces/acme')
    await worker.get('/workspaces/acme', 'navigate')
    expect(worker.stores.get('ontask-pages-v1')!.entries.size).toBe(0)
  })

  it('forgets the pages of an older version once it sees a new one', async () => {
    const worker = start()
    const build = (id: string) =>
      `self.__next_f.push([1,"0:{\\"P\\":null,\\"b\\":\\"${id}\\"}"])`
    pages['/workspaces'] = pages['/workspaces/acme'] = build('one')
    await worker.get('/workspaces', 'navigate')
    await worker.get('/workspaces/acme', 'navigate')
    const kept = () => [...worker.stores.get('ontask-pages-v1')!.entries.keys()]
    await worker.get('/workspaces', 'navigate')
    expect(kept()).toHaveLength(2)
    pages['/workspaces'] = build('two')
    await worker.get('/workspaces', 'navigate')
    expect(kept()).toEqual([`${ORIGIN}/workspaces`])
  })

  it('keeps the page the app names, once', async () => {
    const worker = start()
    const keep = () =>
      worker.fire('message', {
        data: { type: 'keep', path: '/workspaces/acme' },
      })
    await keep()
    await keep()
    expect(asked.filter(path => path === '/workspaces/acme')).toHaveLength(1)
    expect([...worker.stores.get('ontask-pages-v1')!.entries.keys()]).toEqual([
      `${ORIGIN}/workspaces`,
      `${ORIGIN}/workspaces/acme`,
    ])
  })

  it('keeps no other page, no missing one, and none for a search', async () => {
    const worker = start()
    await worker.get('/', 'navigate')
    await worker.get('/workspaces/gone', 'navigate')
    await worker.get('/workspaces/acme?invite=1', 'navigate')
    expect(worker.stores.get('ontask-pages-v1')?.entries.size ?? 0).toBe(0)
  })

  it('leaves everything else to the browser', async () => {
    const worker = start()
    expect(await worker.get('/api/reports')).toBeUndefined()
    expect(
      await worker.get('https://db.supabase.test/rest/v1/tasks'),
    ).toBeUndefined()
    expect(await worker.get('/workspaces', 'navigate', 'POST')).toBeUndefined()
  })

  it('removes what an older version kept, and nothing of others', async () => {
    const worker = start()
    for (const name of ['ontask-pages-v0', 'ontask-pages-v1', 'other'])
      worker.stores.set(name, new FakeCache())
    await worker.fire('activate')
    expect([...worker.stores.keys()]).toEqual(['ontask-pages-v1', 'other'])
  })
})

describe('alerts', () => {
  const alert = {
    id: 'n-1',
    title: 'Sara gave you a task',
    body: 'Write the copy',
    href: '/workspaces/acme?task=1',
    tag: 'n-1',
    urgent: false,
    sticky: false,
  }
  const push = (worker: ReturnType<typeof start>, overrides = {}) =>
    worker.fire('push', { data: { json: () => ({ ...alert, ...overrides }) } })
  const inFront = {
    focused: true,
    visibilityState: 'visible',
    url: `${ORIGIN}/workspaces/acme`,
  }

  it('shows it while OnTask is closed or behind something else', async () => {
    const worker = start()
    await push(worker)
    worker.windows.push({ focused: false, visibilityState: 'visible' })
    await push(worker)
    expect(worker.showNotification).toHaveBeenCalledTimes(2)
    expect(worker.showNotification).toHaveBeenCalledWith(
      'Sara gave you a task',
      expect.objectContaining({ body: 'Write the copy', tag: 'n-1' }),
    )
  })

  it('leaves it to the page in front, but for an event reminder', async () => {
    const worker = start()
    worker.windows.push(inFront)
    await push(worker)
    expect(worker.showNotification).not.toHaveBeenCalled()
    await push(worker, { urgent: true })
    expect(worker.showNotification).toHaveBeenCalledTimes(1)
  })

  it('shows it over a page that has no bell', async () => {
    const worker = start()
    worker.windows.push({ ...inFront, url: `${ORIGIN}/workspaces` })
    await push(worker)
    expect(worker.showNotification).toHaveBeenCalledTimes(1)
  })

  it('puts the number of unread ones on the icon, also when it shows nothing', async () => {
    const worker = start()
    worker.windows.push(inFront)
    await push(worker, { unread: 3 })
    expect(worker.setAppBadge).toHaveBeenCalledWith(3)
    worker.setAppBadge.mockRejectedValue(new Error('no'))
    worker.windows.pop()
    await push(worker, { unread: 4 })
    expect(worker.showNotification).toHaveBeenCalledTimes(1)
  })

  it('always shows it in Safari, which demands it', async () => {
    const worker = start(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605 Version/18.0 Mobile Safari/604.1',
    )
    worker.windows.push(inFront)
    await push(worker)
    expect(worker.showNotification).toHaveBeenCalledTimes(1)
  })

  it('shows something for one it cannot read', async () => {
    const worker = start()
    await worker.fire('push', {
      data: {
        json: () => {
          throw new SyntaxError('no')
        },
      },
    })
    expect(worker.showNotification).toHaveBeenCalledWith(
      'OnTask',
      expect.objectContaining({ body: 'Something new is waiting for you.' }),
    )
  })

  const click = (worker: ReturnType<typeof start>, data: object) =>
    worker.fire('notificationclick', { notification: { close() {}, data } })

  it('a click opens it in the window that is there', async () => {
    const worker = start()
    const client = { ...inFront, focus: vi.fn(), postMessage: vi.fn() }
    worker.windows.push(client)
    await click(worker, { id: 'n-1', href: alert.href })
    expect(client.focus).toHaveBeenCalled()
    expect(client.postMessage).toHaveBeenCalledWith({
      type: 'open',
      path: '/workspaces/acme?task=1',
      id: 'n-1',
    })
    expect(worker.openWindow).not.toHaveBeenCalled()
  })

  it('or in a new one, and never on another site', async () => {
    const worker = start()
    await click(worker, { id: 'n-1', href: alert.href })
    expect(worker.openWindow).toHaveBeenCalledWith(
      '/workspaces/acme?task=1#read=n-1',
    )
    await click(worker, { id: 'n-1', href: 'https://evil.test/x' })
    expect(worker.openWindow).toHaveBeenCalledTimes(1)
  })
})
