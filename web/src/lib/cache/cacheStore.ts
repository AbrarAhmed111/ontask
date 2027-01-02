import type { CacheRecord } from '@/lib/cache/idb'
import {
  clearRecords,
  deleteRecord,
  deleteRecordsExceptUser,
  deleteRecordsForWorkspace,
  getRecord,
  getRecordsOfUser,
  putRecord,
} from '@/lib/cache/idb'

// The local cache of application data. Ground rules (local-cache.md §7, §11):
//
//  - Supabase is the source of truth; what is stored here is a snapshot that
//    may be stale. It is only ever used to paint something sooner -- never to
//    decide who may see or do anything. RLS and the server stay authoritative.
//  - Every record belongs to exactly one signed-in user, and every read names
//    that user, so one account's data can't be returned for another.
//  - Nothing secret is stored here (no tokens, no keys) -- only rows the user
//    could already read from Supabase.
//
// Theme/accent stays out of this store on purpose: it has to be readable
// synchronously before first paint, which IndexedDB can't do (see
// lib/redux/persist.ts, which is the localStorage half of the picture).

// Bump when the SHAPE of a stored payload changes incompatibly. A record
// written under any other version is treated as missing and removed, so an old
// build's data can never reach code that expects the new shape.
export const CACHE_SCHEMA_VERSION = 1

export type CacheHit<T> = { data: T; cachedAt: number }

// Incremented every time cached data is wiped (logout, account change).
// Anything that started before a wipe compares the epoch before writing, so a
// response that lands *after* logout can't put the old user's data back.
let epoch = 0
export function getCacheEpoch(): number {
  return epoch
}

// Who the records currently in this browser belong to, as far as this page
// load has established. `undefined` = not yet reconciled.
let owner: string | null | undefined

// The same records in memory, for as long as the page is loaded. The disk answers
// a moment later, never at once, so a page drawn from it alone starts out empty
// every time it is opened. Follows every write and every removal below.
const memory = new Map<string, CacheRecord>()
// Anything else a page has read and would like to show at once when it is opened
// again, by a name that says what it is.
const kept = new Map<string, unknown>()
// Counts removals, for a read of the disk that is under way meanwhile.
let removals = 0
// Whose records memory was filled with.
let warmed: string | null = null

const forget = (gone: (record: CacheRecord) => boolean) => {
  removals += 1
  kept.clear()
  memory.forEach((record, key) => {
    if (gone(record)) memory.delete(key)
  })
}

const KEPT = 'page'
const KEPT_FOR_MS = 3 * 24 * 60 * 60 * 1000
// With the version of OnTask, so that a later one never gets a shape it does not
// know.
const keptScope = (name: string) => `${process.env.APP_VERSION}|${name}`
const person = () => owner || warmed

export function recall<T>(name: string): T | undefined {
  if (kept.has(name)) return kept.get(name) as T
  const userId = person()
  return userId ? peekCache<T>(userId, KEPT, keptScope(name))?.data : undefined
}

// With a workspace it is also on disk, for the next time the app is opened, and
// goes when access to that workspace does. Without one it is in memory only.
export function keep(name: string, value: unknown, workspaceId?: string) {
  const userId = person()
  if (workspaceId && userId)
    void writeCache(userId, KEPT, keptScope(name), value, workspaceId)
  else kept.set(name, value)
}

// What memory has of an entry, without waiting.
export function peekCache<T>(
  userId: string,
  entity: string,
  scopeId = 'all',
): CacheHit<T> | undefined {
  const record = memory.get(cacheKey(userId, entity, scopeId))
  return record && { data: record.data as T, cachedAt: record.cachedAt }
}

// Reads everything of one person from the disk at once, so that the pages opened
// from now on find it in memory.
export async function warmCache(userId: string): Promise<void> {
  if (warmed === userId) return
  warmed = userId
  const before = removals
  const records = await getRecordsOfUser(userId)
  // Something was removed meanwhile; this may still hold it.
  if (removals !== before) return
  for (const record of records) {
    if (
      record.userId !== userId ||
      record.schemaVersion !== CACHE_SCHEMA_VERSION
    )
      continue
    const isOld =
      record.entity === KEPT &&
      (!record.scopeId.startsWith(keptScope('')) ||
        Date.now() - record.cachedAt > KEPT_FOR_MS)
    if (isOld) void deleteRecord(record.key)
    else if (!memory.has(record.key)) memory.set(record.key, record)
  }
}

function cacheKey(userId: string, entity: string, scopeId: string) {
  // userId is a uuid and entity a fixed name, so neither contains ':'; scopeId
  // is last, so whatever it contains the key stays unambiguous.
  return `${userId}:${entity}:${scopeId}`
}

// `scopeId` narrows an entity to one workspace/goal/task where that applies;
// entities that exist once per user use the default.
export async function readCache<T>(
  userId: string,
  entity: string,
  scopeId = 'all',
): Promise<CacheHit<T> | undefined> {
  if (!userId) return undefined
  const record = await getRecord(cacheKey(userId, entity, scopeId))
  if (!record) return undefined
  // Belt and braces: the key already embeds the user, but a record that
  // somehow disagrees with it is never returned.
  if (record.userId !== userId) return undefined
  if (record.schemaVersion !== CACHE_SCHEMA_VERSION) {
    // Written by another build; it can't be trusted to have today's shape.
    // Dropping it costs one cold load, which is exactly what it would cost
    // anyway.
    void deleteRecord(record.key)
    return undefined
  }
  return { data: record.data as T, cachedAt: record.cachedAt }
}

// `workspaceId` says which workspace the record belongs to (when it belongs to
// one), so clearWorkspaceCache can drop it with the rest. It is bookkeeping for
// invalidation, separate from `scopeId`, which is only part of the lookup key.
export async function writeCache<T>(
  userId: string,
  entity: string,
  scopeId: string,
  data: T,
  workspaceId: string | null = null,
): Promise<void> {
  if (!userId) return
  const record: CacheRecord = {
    key: cacheKey(userId, entity, scopeId),
    userId,
    workspaceId,
    entity,
    scopeId,
    schemaVersion: CACHE_SCHEMA_VERSION,
    cachedAt: Date.now(),
    data,
  }
  memory.set(record.key, record)
  await putRecord(record)
}

// Removes one entry. Moves the epoch like every other removal, so a write that
// was already scheduled for it cannot put it back.
export async function deleteCache(
  userId: string,
  entity: string,
  scopeId = 'all',
): Promise<void> {
  if (!userId) return
  epoch += 1
  const key = cacheKey(userId, entity, scopeId)
  forget(record => record.key === key)
  await deleteRecord(key)
}

// The user no longer has access to this workspace (it was deleted, they left
// or were removed, or the server says they can't see it): everything cached
// for it goes, so it can't be shown again from disk. Moves the epoch like any
// other wipe, so a response that was already in flight can't write it back.
export async function clearWorkspaceCache(
  userId: string,
  workspaceId: string,
): Promise<void> {
  if (!userId || !workspaceId) return
  epoch += 1
  forget(
    record => record.userId === userId && record.workspaceId === workspaceId,
  )
  await deleteRecordsForWorkspace(userId, workspaceId)
}

// Signed out: nothing of the previous session's is left on the device.
export async function clearAllCache(): Promise<void> {
  epoch += 1
  owner = null
  warmed = null
  forget(() => true)
  await clearRecords()
}

// Called whenever the signed-in user is (re)established. Keeps at most one
// account's data on the device:
//
//   signed in as A  -> anything that isn't A's is removed (account switch, or
//                      a session that ended without an explicit logout)
//   signed out      -> everything is removed
//
// It is a no-op when the owner hasn't changed, so the tab-focus auth events
// that fire this repeatedly don't rescan the store each time.
export async function reconcileCacheOwner(userId: string | null) {
  if (owner === userId) return
  // The first time the page hears who it is, memory may be filled for them
  // already.
  const isSame =
    owner === undefined &&
    userId !== null &&
    (!warmed || warmed === userId) &&
    Array.from(memory.values()).every(record => record.userId === userId)
  owner = userId
  epoch += 1
  if (!isSame) {
    warmed = null
    forget(record => record.userId !== userId)
  }
  if (userId) await deleteRecordsExceptUser(userId)
  else await clearRecords()
}
