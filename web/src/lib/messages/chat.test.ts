import { describe, expect, it, vi } from 'vitest'
import { mentionAt, mentionsIn } from '@/lib/messages/drafts'
import {
  MAX_FILE_BYTES,
  acceptFiles,
  chatFilePath,
  durationLabel,
  fileShape,
  localFile,
} from '@/lib/messages/files'
import {
  allowedUrl,
  isPublicAddress,
  readPreview,
} from '@/lib/messages/linkPreview'
import { PresenceRow, presenceOf, presenceText } from '@/lib/messages/presence'
import {
  closeWindow,
  loadWindows,
  minimizeWindow,
  openWindow,
  saveWindows,
  windowsThatFit,
} from '@/lib/messages/windows'

describe('whether somebody is there', () => {
  const now = Date.UTC(2026, 11, 26, 12)
  const row = (values: Partial<PresenceRow> = {}): PresenceRow => ({
    user_id: 'sara',
    state: 'online',
    choice: 'auto',
    dnd_until: null,
    seen_at: new Date(now - 60_000).toISOString(),
    ...values,
  })
  const ago = (minutes: number) =>
    new Date(now - minutes * 60_000).toISOString()

  it('is what their browser said, unless they chose something', () => {
    expect(presenceOf(row(), now)).toBe('online')
    expect(presenceOf(row({ state: 'away' }), now)).toBe('away')
    expect(presenceOf(row({ choice: 'away' }), now)).toBe('away')
    expect(presenceOf(row({ choice: 'dnd' }), now)).toBe('dnd')
    expect(presenceOf(undefined, now)).toBe('offline')
  })

  it('ends when nothing is heard of them, whatever they chose', () => {
    expect(presenceOf(row({ seen_at: ago(6), choice: 'dnd' }), now)).toBe(
      'offline',
    )
    expect(presenceOf(row({ state: 'offline' }), now)).toBe('offline')
  })

  it('ends "do not disturb" at its time', () => {
    expect(presenceOf(row({ choice: 'dnd', dnd_until: ago(-10) }), now)).toBe(
      'dnd',
    )
    expect(presenceOf(row({ choice: 'dnd', dnd_until: ago(1) }), now)).toBe(
      'online',
    )
  })

  it('says when they were last there', () => {
    const text = (minutes: number) =>
      presenceText(row({ seen_at: ago(minutes), state: 'offline' }), now)
    expect(text(5)).toBe('Active 5 min ago')
    expect(text(130)).toBe('Active 2 h ago')
    expect(text(26 * 60)).toBe('Active yesterday')
    expect(presenceText(undefined, now)).toBe('Offline')
  })
})

describe('the floating windows', () => {
  const open = (...ids: string[]) => ids.map(id => ({ id, minimized: false }))

  it('are one for each conversation, four at most', () => {
    let windows = openWindow([], 'a')
    windows = minimizeWindow(windows, 'a', true)
    // Again: the same one, unfolded.
    expect(openWindow(windows, 'a')).toEqual(open('a'))
    for (const id of ['b', 'c', 'd', 'e']) windows = openWindow(windows, id)
    expect(windows.map(w => w.id)).toEqual(['b', 'c', 'd', 'e'])
    expect(closeWindow(windows, 'c').map(w => w.id)).toEqual(['b', 'd', 'e'])
  })

  it('make room for the newest on a narrow screen', () => {
    const all = open('a', 'b', 'c', 'd')
    const ids = (width: number, list = false) =>
      windowsThatFit(all, width, list).map(w => w.id)
    expect(ids(1920)).toEqual(['a', 'b', 'c', 'd'])
    expect(ids(1100)).toEqual(['b', 'c', 'd'])
    expect(ids(1100, true)).toEqual(['d'])
    // Always the last one, however narrow.
    expect(ids(300)).toEqual(['d'])
  })

  it('come back after a reload, for the same person only', () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
      },
    })
    saveWindows('w', 'me', open('a'))
    expect(loadWindows('w', 'me')).toEqual(open('a'))
    expect(loadWindows('w', 'sara')).toEqual([])
    kept.forEach((_, key) => kept.set(key, '[{"id":1},null,"x"]'))
    expect(loadWindows('w', 'me')).toEqual([])
    vi.unstubAllGlobals()
  })
})

describe('files in a message', () => {
  const file = (name: string, size: number, type = '') =>
    ({ name, size, type }) as File

  it('are taken up to a number and a size, and it says why not', () => {
    expect(acceptFiles([file('a', 5)], 0)).toEqual({
      accepted: [file('a', 5)],
      problem: null,
    })
    expect(acceptFiles([file('big.zip', MAX_FILE_BYTES + 1)], 0)).toEqual({
      accepted: [],
      problem: 'big.zip is larger than 50 MB.',
    })
    expect(acceptFiles([file('no', 0)], 0).problem).toBe('no is empty.')
    const many = Array.from({ length: 4 }, (_, i) => file(`${i}`, 1))
    expect(acceptFiles(many, 8)).toMatchObject({
      accepted: many.slice(0, 2),
      problem: 'Send up to 10 files at a time.',
    })
  })

  it('go where the database allows this person to put them', () => {
    const path = chatFilePath(
      'c1',
      'm1',
      'me',
      localFile(file('../../Ünï côde/x.PDF', 1)),
    )
    expect(path.split('/')).toHaveLength(4)
    expect(path).toMatch(/^c1\/m1\/me\/[0-9a-f-]{36}-[\w.-]+\.pdf$/)
  })

  it('are shown on the page only when they cannot carry a script', () => {
    const shape = (type: string) => fileShape({ type })
    expect(shape('image/png')).toBe('image')
    expect(shape('video/mp4')).toBe('video')
    expect(shape('audio/webm;codecs=opus')).toBe('audio')
    expect(shape('application/pdf')).toBe('pdf')
    for (const type of ['image/svg+xml', 'text/html', 'application/zip', ''])
      expect(shape(type)).toBe('other')
    expect(durationLabel(65)).toBe('1:05')
  })
})

describe('mentions while writing', () => {
  it('begin with an "@" at the caret', () => {
    expect(mentionAt('Hi @sa', 6)).toEqual({ from: 3, query: 'sa' })
    expect(mentionAt('@', 1)).toEqual({ from: 0, query: '' })
    expect(mentionAt('@Sara Kh', 8)).toEqual({ from: 0, query: 'Sara Kh' })
    expect(mentionAt('me@sa', 5)).toBeNull()
    expect(mentionAt('@sara is not here', 17)).toBeNull()
  })

  it('count only while the name still stands there', () => {
    const picked = { 'Sara Khan': 'sara', Omar: 'omar' }
    expect(mentionsIn('Hi @Sara Khan!', picked)).toEqual({
      ids: ['sara'],
      all: false,
    })
    expect(mentionsIn('@Omari @everyone', picked)).toEqual({
      ids: [],
      all: true,
    })
  })
})

describe('the card of a link', () => {
  it('never reaches into a private network', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.100.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      '::',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::',
      'nonsense',
    ])
      expect(isPublicAddress(address), address).toBe(false)
    expect(isPublicAddress('93.184.216.34')).toBe(true)
    expect(isPublicAddress('2606:2800:220:1::1')).toBe(true)
  })

  it('takes only ordinary web addresses', () => {
    for (const url of [
      'ftp://x.co',
      'file:///etc/passwd',
      'http://localhost/',
      'http://127.0.0.1/',
      'http://2130706433/',
      'http://0x7f.1/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'https://x.co:8080/',
      'https://user:pass@x.co/',
      'nonsense',
    ])
      expect(allowedUrl(url), url).toBeNull()
    expect(allowedUrl('https://x.co/a')?.href).toBe('https://x.co/a')
  })

  it('has what the page says about itself', () => {
    const url = new URL('https://x.co/a')
    expect(
      readPreview(
        `<title>No</title><meta content='It&#39;s &amp; that' property="og:title">
         <meta name="description" content="About  it">`,
        url,
      ),
    ).toEqual({ title: "It's & that", description: 'About it', site: 'x.co' })
    expect(readPreview('<title> A\n b </title>', url)?.title).toBe('A b')
    expect(readPreview('<p>x</p>', url)).toBeNull()
  })
})
