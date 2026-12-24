import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// A table the app listens to must be in the supabase_realtime publication, or
// nothing arrives; and one it listens to with a filter needs a full replica
// identity, or its deletes never match the filter (see migration
// 20261224120000). Both live in SQL, far from the subscription, so check them.

const root = process.cwd()

function filesIn(dir: string, pattern: RegExp): string[] {
  return readdirSync(join(root, dir), { recursive: true })
    .map(String)
    .filter(name => pattern.test(name) && !name.includes('.test.'))
    .map(name => readFileSync(join(root, dir, name), 'utf8'))
}

const source = filesIn('src', /\.tsx?$/)
const migrations = filesIn('supabase/migrations', /\.sql$/).join('\n')

const subscriptions = source.flatMap(text =>
  [
    ...text.matchAll(
      /\{\s*event: '[^']+',\s*schema: 'public',\s*table: '([a-z_]+)',?\s*(filter)?/g,
    ),
  ].map(match => ({ table: match[1], filtered: match[2] === 'filter' })),
)

// Rows here are not deleted while someone is watching them.
const NEVER_DELETED = new Set([
  'task_events',
  'workspace_daily_summaries',
  'workspace_live_comments',
  'workspaces',
])

describe('realtime subscriptions', () => {
  it('finds the subscriptions in the source', () => {
    expect(subscriptions.length).toBeGreaterThan(25)
  })

  it('only listens to published tables', () => {
    const unpublished = subscriptions
      .map(s => s.table)
      .filter(
        table =>
          !migrations.includes(
            `alter publication supabase_realtime add table public.${table};`,
          ),
      )
    expect(unpublished).toEqual([])
  })

  it('logs the whole old row of every filtered table that loses rows', () => {
    const missing = subscriptions
      .filter(s => s.filtered && !NEVER_DELETED.has(s.table))
      .map(s => s.table)
      .filter(
        table =>
          !migrations.includes(
            `alter table public.${table} replica identity full;`,
          ),
      )
    expect(missing).toEqual([])
  })
})
