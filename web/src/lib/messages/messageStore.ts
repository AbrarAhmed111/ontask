import { CHAT_BUCKET, LocalFile, chatFilePath } from '@/lib/messages/files'
import { HOLD_MS, Hold, holdBack } from '@/lib/messages/hold'
import {
  MESSAGE_COLUMNS,
  Message,
  MessageRow,
  rowToMessage,
} from '@/lib/messages/messages'
import { uploadChatFile } from '@/lib/messages/upload'
import { createClient } from '@/lib/supabase/client'
import { showErrorToast } from '@/lib/toast'

// The messages on this page, of every conversation that was opened: the Inbox
// and the floating windows show the same ones. One subscription for the whole
// workspace feeds it (see useChat); a changed row is put in its place without
// asking the server again. Nothing is kept on the device.

const PAGE = 50
// How far "Jump to" loads back at most, in one go.
const REACH = 1000
// What stays loaded of conversations that are closed.
const KEPT = 12

export type Feed = {
  // Oldest first. Null until the first answer.
  messages: Message[] | null
  outgoing: Message[]
  hasOlder: boolean
  loadingOlder: boolean
  failed: boolean
}

export type Draft = {
  body: string
  files?: LocalFile[]
  replyToId?: string | null
  threadRootId?: string | null
  mentions?: string[]
  mentionsAll?: boolean
  forwarded?: boolean
}

const EMPTY: Feed = {
  messages: null,
  outgoing: [],
  hasOlder: false,
  loadingOlder: false,
  failed: false,
}

// A thread is a feed of its own.
export const feedKey = (conversationId: string, rootId?: string | null) =>
  rootId ? `${conversationId}/${rootId}` : conversationId

const older = (a: Message, b: Message) =>
  Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
  // Finer than a millisecond.
  (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
  (a.id < b.id ? -1 : 1)

export function mergeMessages(
  current: Message[],
  arrived: Message[],
): Message[] {
  const byId = new Map(current.map(message => [message.id, message]))
  for (const message of arrived) byId.set(message.id, message)
  return [...byId.values()].sort(older)
}

type Failure = { code?: string; message?: string } | null

export class MessageStore {
  private feeds = new Map<string, Feed>()
  private listeners = new Set<() => void>()
  // How many places show a feed.
  private shown = new Map<string, number>()
  private queues = new Map<string, Promise<void>>()
  private uploads = new Map<string, AbortController>()
  // Messages that can still be taken back, by their id.
  private holds = new Map<string, Hold>()
  private closed = false
  // Messages that are quoted, or the start of a thread, and not loaded here.
  // Null when they can't be read.
  private quoted = new Map<string, Message | null>()
  private asked = new Set<string>()

  // As it is shown on one's own messages until they are sent.
  myName = ''

  constructor(
    private readonly myId: string,
    private readonly holdMs = HOLD_MS,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  feed = (key: string): Feed => this.feeds.get(key) ?? EMPTY

  // One message by its id. Undefined while it is fetched, null when it is out of
  // reach. Safe to call while rendering.
  find = (key: string, id: string): Message | null | undefined => {
    const here =
      this.feeds.get(key)?.messages?.find(m => m.id === id) ??
      this.quoted.get(id)
    if (here === undefined && !this.asked.has(id)) {
      if (this.asked.size === 0) setTimeout(() => void this.fetchQuoted(), 20)
      this.asked.add(id)
    }
    return here
  }

  private async fetchQuoted() {
    const ids = [...this.asked]
    const { data, error } = await createClient()
      .from('messages')
      .select(MESSAGE_COLUMNS)
      .in('id', ids)
      .then(
        result => result,
        () => ({ data: null, error: { message: 'network' } }),
      )
    ids.forEach(id => this.asked.delete(id))
    // Asked for again the next time it is drawn.
    if (error || this.closed) return
    const found = new Map(
      ((data ?? []) as unknown as MessageRow[]).map(row => [
        row.id,
        rowToMessage(row),
      ]),
    )
    for (const id of ids) this.quoted.set(id, found.get(id) ?? null)
    this.changed()
  }

  // Again after `dispose`: React may take a component out and put it back.
  start() {
    this.closed = false
  }

  // Called when the page is left, or somebody else signs in. What was sent is
  // still delivered.
  dispose() {
    this.closed = true
    for (const hold of this.holds.values()) hold.release()
  }

  // Whether something is lost when the browser closes the page now.
  isSending = () =>
    [...this.feeds.values()].some(feed =>
      feed.outgoing.some(m => m.state === 'sending'),
    )

  open(key: string): () => void {
    this.shown.set(key, (this.shown.get(key) ?? 0) + 1)
    if (!this.feeds.get(key)?.messages) void this.load(key)
    return () => {
      const left = (this.shown.get(key) ?? 1) - 1
      if (left > 0) {
        this.shown.set(key, left)
        return
      }
      this.shown.delete(key)
      this.forget()
    }
  }

  // The feeds nobody looks at any more, but for the last few.
  private forget() {
    const idle = [...this.feeds.keys()].filter(
      key => !this.shown.has(key) && this.feed(key).outgoing.length === 0,
    )
    for (const key of idle.slice(0, Math.max(0, idle.length - KEPT)))
      this.feeds.delete(key)
  }

  // Access ended: nothing of it stays on screen.
  drop(conversationId: string) {
    let dropped = false
    for (const key of [...this.feeds.keys()])
      if (key.split('/')[0] === conversationId)
        dropped = this.feeds.delete(key) || dropped
    if (dropped) this.changed()
  }

  private changed() {
    if (!this.closed) this.listeners.forEach(listener => listener())
  }

  private update(key: string, change: (feed: Feed) => Feed) {
    this.feeds.set(key, change(this.feed(key)))
    this.changed()
  }

  private query(key: string) {
    const [conversationId, rootId] = key.split('/')
    const rows = createClient()
      .from('messages')
      .select(MESSAGE_COLUMNS)
      .eq('conversation_id', conversationId)
    return rootId
      ? rows.eq('thread_root_id', rootId)
      : rows.is('thread_root_id', null)
  }

  // After the messages could not be loaded.
  again(key: string) {
    this.update(key, feed => ({ ...feed, failed: false }))
    void this.load(key)
  }

  // The last page; or again everything that is loaded, after the connection was
  // gone and changes were missed.
  private async load(key: string) {
    const before = this.feed(key).messages
    const from = before && before.length > PAGE ? before[0].createdAt : null
    const base = this.query(key)
    const { data, error } = await (from ? base.gte('created_at', from) : base)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(from ? REACH : PAGE + 1)
      .then(
        result => result,
        () => ({ data: null, error: { message: 'network' } }),
      )
    if (this.closed) return
    if (error) {
      this.update(key, feed => ({ ...feed, failed: true }))
      return
    }
    const rows = ((data ?? []) as unknown as MessageRow[]).map(rowToMessage)
    const page = from ? rows : rows.slice(0, PAGE)
    this.update(key, feed => ({
      ...feed,
      failed: false,
      // What was here and is not in the answer cannot be read any more. What
      // came over realtime while waiting is newer than the answer.
      messages: mergeMessages(
        page,
        (feed.messages ?? []).filter(m => !(before ?? []).includes(m)),
      ),
      hasOlder: from ? feed.hasOlder : rows.length > PAGE,
      outgoing: feed.outgoing.filter(m => !page.some(p => p.id === m.id)),
    }))
  }

  // After a lost connection.
  refresh() {
    for (const key of [...this.feeds.keys()]) {
      if (this.shown.has(key)) void this.load(key)
      else if (this.feed(key).outgoing.length === 0) this.feeds.delete(key)
      for (const message of this.feed(key).outgoing)
        if (message.state === 'failed' && message.problem === 'network')
          this.retry(key, message)
    }
  }

  async showOlder(key: string) {
    const feed = this.feed(key)
    const oldest = feed.messages?.[0]
    if (!oldest || !feed.hasOlder || feed.loadingOlder) return
    this.update(key, f => ({ ...f, loadingOlder: true }))
    const { data, error } = await this.query(key)
      .lt('created_at', oldest.createdAt)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE + 1)
      .then(
        result => result,
        () => ({ data: null, error: { message: 'network' } }),
      )
    if (this.closed) return
    const rows = ((data ?? []) as unknown as MessageRow[]).map(rowToMessage)
    this.update(key, f => ({
      ...f,
      loadingOlder: false,
      ...(!error && {
        messages: mergeMessages(rows.slice(0, PAGE), f.messages ?? []),
        hasOlder: rows.length > PAGE,
      }),
    }))
  }

  // Loads back to a moment, so that a message from then can be shown. False when
  // it is too far.
  async reach(key: string, createdAt: string): Promise<boolean> {
    for (let step = 0; step < 5; step++) {
      const { messages, hasOlder } = this.feed(key)
      const oldest = messages?.[0]
      if (!oldest) return false
      if (Date.parse(oldest.createdAt) <= Date.parse(createdAt) || !hasOlder)
        return true
      const { data, error } = await this.query(key)
        .gte('created_at', createdAt)
        .lt('created_at', oldest.createdAt)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(REACH)
      if (error || this.closed) return false
      const rows = ((data ?? []) as unknown as MessageRow[]).map(rowToMessage)
      if (rows.length === 0) return true
      this.update(key, f => ({
        ...f,
        messages: mergeMessages(rows, f.messages ?? []),
      }))
    }
    return false
  }

  // A row from realtime, or the answer to something done here.
  receive(row: MessageRow) {
    const message = rowToMessage(row)
    const key = feedKey(message.conversationId, message.threadRootId)
    if (this.quoted.has(message.id)) {
      this.quoted.set(message.id, message)
      this.changed()
    }
    const feed = this.feeds.get(key)
    if (!feed) return
    const waiting = feed.outgoing.some(m => m.id === message.id)
    const known = feed.messages?.find(m => m.id === message.id)
    const oldest = feed.messages?.[0]
    // A change to something older than what is loaded.
    if (
      !known &&
      feed.hasOlder &&
      oldest &&
      Date.parse(message.createdAt) < Date.parse(oldest.createdAt)
    )
      return
    this.update(key, f => ({
      ...f,
      messages: f.messages && mergeMessages(f.messages, [message]),
      outgoing: waiting
        ? f.outgoing.filter(m => m.id !== message.id)
        : f.outgoing,
    }))
  }

  // Shown at once; put right by the row that comes back.
  patch(message: Message, change: Partial<Message>) {
    const key = feedKey(message.conversationId, message.threadRootId)
    if (!this.feeds.get(key)?.messages) return
    this.update(key, feed => ({
      ...feed,
      messages:
        feed.messages?.map(m =>
          m.id === message.id ? { ...m, ...change } : m,
        ) ?? null,
    }))
  }

  send(conversationId: string, draft: Draft) {
    const body = draft.body.trim()
    const files = draft.files ?? []
    if (!body && files.length === 0) return
    const message: Message = {
      id: crypto.randomUUID(),
      conversationId,
      authorId: this.myId,
      authorName: this.myName,
      kind: 'text',
      body,
      createdAt: new Date().toISOString(),
      editedAt: null,
      deletedAt: null,
      replyToId: draft.replyToId ?? null,
      threadRootId: draft.threadRootId ?? null,
      replyCount: 0,
      lastReplyAt: null,
      mentions: draft.mentions ?? [],
      mentionsAll: draft.mentionsAll ?? false,
      reactions: {},
      files: [],
      forwarded: draft.forwarded ?? false,
      pinnedAt: null,
      state: 'sending',
      uploads: files,
    }
    const key = feedKey(conversationId, message.threadRootId)
    this.update(key, feed => ({
      ...feed,
      outgoing: [...feed.outgoing, message],
    }))
    // Whoever writes on has no second thoughts about what came before.
    for (const { id } of this.feed(key).outgoing) this.holds.get(id)?.release()
    if (this.holdMs > 0) {
      const hold = holdBack(this.holdMs)
      this.holds.set(message.id, hold)
      void hold.over.then(() => this.holds.delete(message.id))
    }
    this.enqueue(key, message.id)
  }

  // To another conversation. The files are copied, so that those of one
  // conversation never open to the people of another.
  async forward(
    message: Message,
    conversationId: string,
  ): Promise<string | null> {
    const id = crypto.randomUUID()
    const supabase = createClient()
    const copies: string[] = []
    const failed = 'Couldn’t forward the message.'
    try {
      const attachments = []
      for (const file of message.files) {
        const name = file.path.split('/').at(-1)!.slice(37)
        const path = `${conversationId}/${id}/${this.myId}/${crypto.randomUUID()}-${name}`
        const { error } = await supabase.storage
          .from(CHAT_BUCKET)
          .copy(file.path, path)
        if (error) throw error
        copies.push(path)
        attachments.push({
          path,
          name: file.name,
          type: file.type,
          size: file.size,
          ...(file.duration !== null && { duration: file.duration }),
        })
      }
      const { data, error } = await supabase.rpc('send_message', {
        p_id: id,
        p_conversation_id: conversationId,
        p_body: message.body,
        p_attachments: attachments,
        p_forwarded: true,
      })
      if (error) throw error
      const row = (Array.isArray(data) ? data[0] : data) as MessageRow | null
      if (row?.id) this.receive(row)
      return null
    } catch (error) {
      if (copies.length > 0)
        void supabase.storage.from(CHAT_BUCKET).remove(copies)
      const { code, message: text } = error as {
        code?: string
        message?: string
      }
      return code === '22023' && text ? text : failed
    }
  }

  retry(key: string, message: Message) {
    this.change(key, message.id, { state: 'sending', problem: undefined })
    this.enqueue(key, message.id)
  }

  // Takes a message back that nobody has got yet. Null when it is too late.
  cancel(key: string, id: string): Message | null {
    const message = this.feed(key).outgoing.find(m => m.id === id)
    if (!message || message.state !== 'sending' || message.isPosting)
      return null
    this.discard(key, id)
    this.holds.get(id)?.release()
    return message
  }

  discard(key: string, id: string) {
    this.uploads.get(id)?.abort()
    const message = this.feed(key).outgoing.find(m => m.id === id)
    this.update(key, feed => ({
      ...feed,
      outgoing: feed.outgoing.filter(m => m.id !== id),
    }))
    const paths = (message?.uploads ?? [])
      .filter(file => file.done)
      .map(file => this.pathOf(message!, file))
    if (paths.length > 0)
      void createClient().storage.from(CHAT_BUCKET).remove(paths)
  }

  private async isStillMe() {
    const { data } = await createClient().auth.getSession()
    return data.session?.user.id === this.myId
  }

  private pathOf = (message: Message, file: LocalFile) =>
    chatFilePath(message.conversationId, message.id, this.myId, file)

  private change(key: string, id: string, change: Partial<Message>) {
    this.update(key, feed => ({
      ...feed,
      outgoing: feed.outgoing.map(m => (m.id === id ? { ...m, ...change } : m)),
    }))
  }

  // One after the other in a conversation, so that they arrive in the order they
  // were written.
  private enqueue(key: string, id: string) {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(() =>
      this.deliver(key, id),
    )
    this.queues.set(key, next)
  }

  private async deliver(key: string, id: string) {
    const waiting = () => this.feed(key).outgoing.find(m => m.id === id)
    const message = waiting()
    // Discarded.
    if (!message) return
    const fail = (problem: string) => {
      this.change(key, id, { state: 'failed', problem, isPosting: false })
      // Nobody sees it in its place any more.
      if (this.closed) showErrorToast('Your last message was not sent.')
    }

    const abort = new AbortController()
    this.uploads.set(id, abort)
    try {
      for (const file of message.uploads ?? []) {
        if (file.done) continue
        const progress = (share: number, done = false) =>
          this.change(key, id, {
            uploads: (waiting()?.uploads ?? []).map(f =>
              f.id === file.id ? { ...f, progress: share, done } : f,
            ),
          })
        const result = await uploadChatFile(
          this.pathOf(message, file),
          file.file,
          progress,
          abort.signal,
        )
        if (!waiting()) {
          // Taken back just as it arrived.
          void createClient()
            .storage.from(CHAT_BUCKET)
            .remove([this.pathOf(message, file)])
          return
        }
        if (!result.ok)
          return fail(
            result.network ? 'network' : `Couldn’t upload ${file.file.name}.`,
          )
        progress(1, true)
      }
    } finally {
      this.uploads.delete(id)
    }

    // The files are there already; the message waits until it is certain.
    await this.holds.get(id)?.over
    // Never in the name of somebody else who signed in meanwhile.
    if (this.closed && !(await this.isStillMe())) return
    if (!waiting()) return
    this.change(key, id, { isPosting: true })

    const { data, error } = await createClient()
      .rpc('send_message', {
        p_id: id,
        p_conversation_id: message.conversationId,
        p_body: message.body,
        p_reply_to_id: message.replyToId,
        p_thread_root_id: message.threadRootId,
        p_mentions: message.mentions,
        p_mentions_all: message.mentionsAll,
        p_attachments: (message.uploads ?? []).map(file => ({
          path: this.pathOf(message, file),
          name: file.file.name,
          type: file.file.type,
          size: file.file.size,
          ...(file.duration !== null && { duration: file.duration }),
        })),
        p_forwarded: message.forwarded,
      })
      .then(
        result => result as { data: unknown; error: Failure },
        () => ({ data: null, error: { code: '', message: 'network' } }),
      )
    if (this.closed && !error) return
    if (!error) {
      const row = (Array.isArray(data) ? data[0] : data) as MessageRow | null
      if (row?.id) this.receive(row)
      else await this.load(key)
      return
    }
    // The same message, sent twice at the same moment: it is there.
    if (error.code === '23505') return this.load(key)
    fail(
      error.code === '22023' && error.message
        ? error.message
        : error.code === '42501'
          ? 'You can’t write here any more.'
          : 'network',
    )
  }
}
