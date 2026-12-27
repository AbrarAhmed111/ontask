import { afterEach, describe, expect, it, vi } from 'vitest'
import { titleWithCount } from '@/hooks/useUnreadTitle'
import {
  EMPTY_DRAFT,
  draftPreview,
  saveDraft,
  subscribeToDrafts,
  withTakenBack,
} from '@/lib/messages/drafts'
import {
  emojiAt,
  emojiCount,
  recentEmoji,
  rememberEmoji,
  suggestEmoji,
} from '@/lib/messages/emoji'
import { localFile } from '@/lib/messages/files'

describe('emoji by their name', () => {
  const at = (text: string) => emojiAt(text, text.length)

  it('are looked for after a colon that begins a word', () => {
    expect(at('Nice :hea')).toEqual({ from: 5, query: 'hea' })
    expect(at(':ok')).toEqual({ from: 0, query: 'ok' })
    for (const text of ['At 10:30', 'Note:this', ':)', ':h', ': heart', 'x'])
      expect(at(text), text).toBeNull()
  })

  it('are found by how a word begins, the closest first', () => {
    const signs = (query: string) =>
      suggestEmoji(query, 6).map(([sign]) => sign)
    expect(signs('thumbs').slice(0, 2)).toEqual(['👍', '👎'])
    // "cheers" has it in the middle.
    expect(signs('hee')).not.toContain('🍻')
    expect(signs('zzz')).toEqual([])
    expect(suggestEmoji('s', 3)).toHaveLength(3)
  })
})

describe('a message of nothing but emoji', () => {
  const england = `🏴${String.fromCodePoint(
    ...[...'gbeng'].map(c => 0xe0000 + c.charCodeAt(0)),
    0xe007f,
  )}`

  it('knows how many, whatever they are put together from', () => {
    const one = ['👋', '👍🏽', '👨‍👩‍👧‍👦', '👩🏽‍💻', '❤️‍🔥', '🇵🇰', '❤️', '❤', '1️⃣', england]
    for (const body of one) {
      expect(emojiCount(body), body).toBe(1)
      expect(emojiCount(` ${body} ${body}\n`), body).toBe(2)
      expect(emojiCount(body.repeat(3)), body).toBe(3)
      expect(emojiCount(body.repeat(4)), body).toBe(0)
      expect(emojiCount(`${body} hi`), body).toBe(0)
    }
  })

  it('is not one with anything else in it', () => {
    for (const body of ['', ' ', '12', '#', ':)', '™', '©', '- 👋'])
      expect(emojiCount(body), body).toBe(0)
  })
})

describe('the emoji picked last', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('are each there once, the newest first', () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
      },
    })
    for (const sign of ['👍', '🎉', '👍']) rememberEmoji(sign)
    expect(recentEmoji()).toEqual(['👍', '🎉'])
    for (const key of kept.keys()) kept.set(key, '{broken')
    expect(recentEmoji()).toEqual([])
  })
})

describe('what waits to be sent', () => {
  it('shows in the list until it is sent', () => {
    const heard = vi.fn()
    const stop = subscribeToDrafts(heard)
    saveDraft('me|c', { ...EMPTY_DRAFT, text: ' Half a\n thought ' })
    expect(draftPreview('me|c')).toBe('Half a thought')
    expect(draftPreview('me|other')).toBe('')
    saveDraft('me|c', { ...EMPTY_DRAFT, replyToId: 'm1' })
    expect(draftPreview('me|c')).toBe('')
    const file = localFile(new File(['x'], 'a.txt'))
    saveDraft('me|c', { ...EMPTY_DRAFT, files: [file] })
    expect(draftPreview('me|c')).toBe('1 file')
    saveDraft('me|c', EMPTY_DRAFT)
    expect(draftPreview('me|c')).toBe('')
    expect(heard).toHaveBeenCalledTimes(4)
    stop()
  })
})

it('the number of unread messages stands once before the title', () => {
  expect(titleWithCount('Inbox', 3)).toBe('(3) Inbox')
  expect(titleWithCount('(3) Inbox', 4)).toBe('(4) Inbox')
  expect(titleWithCount('(99+) Inbox', 0)).toBe('Inbox')
  expect(titleWithCount('Inbox', 120)).toBe('(99+) Inbox')
})

describe('a message that was taken back', () => {
  const voice = localFile(new File(['x'], 'voice.webm'), 3)
  const taken = {
    text: 'Hi @Sara',
    files: [{ ...voice, done: true, progress: 1 }],
    mentions: { Sara: 'sara' },
    replyToId: 'm1',
  }

  it('is in the field as it was, ready to be sent anew', () => {
    const back = withTakenBack(EMPTY_DRAFT, taken)
    expect(back).toMatchObject({
      text: 'Hi @Sara',
      mentions: { Sara: 'sara' },
      replyToId: 'm1',
      files: [{ duration: 3, done: false, progress: 0 }],
    })
    expect(back.files[0].id).not.toBe(voice.id)
  })

  it('leaves what was written since', () => {
    const back = withTakenBack(
      { ...EMPTY_DRAFT, text: 'Next', replyToId: 'm2' },
      taken,
    )
    expect(back.text).toBe('Hi @Sara\nNext')
    expect(back.replyToId).toBe('m2')
  })
})
