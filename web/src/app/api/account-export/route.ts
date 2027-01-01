import { NextResponse } from 'next/server'
import { readAll } from '@/lib/supabase/readAll'
import { createClient } from '@/lib/supabase/server'

export const maxDuration = 60

// Each table with what is the person's own in it, and the column that says so.
// Read with their own session: nothing they could not see in the app.
const MINE: [table: string, column: string][] = [
  ['profiles', 'id'],
  ['workspace_members', 'user_id'],
  ['workspace_tasks', 'created_by'],
  ['goals', 'created_by'],
  ['ideas', 'created_by'],
  ['task_notes', 'author_id'],
  ['private_notes', 'user_id'],
  ['task_time_entries', 'user_id'],
  ['work_sessions', 'user_id'],
  ['daily_todos', 'user_id'],
  ['time_blocks', 'user_id'],
  ['daily_updates', 'user_id'],
  ['workspace_events', 'created_by'],
  ['workspace_resources', 'uploaded_by'],
  ['messages', 'author_id'],
  ['project_posts', 'author_id'],
  ['user_notification_preferences', 'user_id'],
]

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const read = await Promise.all(
    MINE.map(async ([table, column]) => {
      const { data, error } = await readAll<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from(table)
            .select('*')
            .eq(column, user.id)
            .order(column === 'id' ? 'id' : 'created_at')
            .range(from, to),
      )
      if (error) console.error(`Exporting ${table} failed:`, error)
      return [table, error ? null : data] as const
    }),
  )
  const missing = read.filter(([, rows]) => !rows).map(([table]) => table)
  return new Response(
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        account: { id: user.id, email: user.email },
        ...(missing.length && { couldNotRead: missing }),
        ...Object.fromEntries(read),
      },
      null,
      2,
    ),
    {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': 'attachment; filename="ontask-my-data.json"',
        'Cache-Control': 'no-store',
      },
    },
  )
}
