import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'

export const maxDuration = 60

// What the Storage API takes in one request.
const FILES_AT_ONCE = 1000

// Deletes a shared workspace for its Owner. The database function checks that
// it is theirs; it is the service role's alone, because the delete cannot run
// as a signed-in person (supabase/migrations/20270106120000_delete_workspace.sql).
// Who asks comes from the session, never from the request.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: unknown
  } | null
  const workspaceId = body?.workspaceId
  if (typeof workspaceId !== 'string' || !workspaceId)
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const service = createServiceRoleClient()
  const { data, error } = await service.rpc('delete_workspace', {
    p_workspace_id: workspaceId,
    p_user_id: user.id,
  })
  if (error?.code === '42501')
    return NextResponse.json(
      { error: 'Only the Owner can delete this workspace.' },
      { status: 403 },
    )
  if (error) {
    console.error('delete_workspace failed:', error)
    return NextResponse.json(
      { error: "Couldn't delete this workspace. Try again." },
      { status: 500 },
    )
  }

  // The workspace is gone by now, so a file that will not go is only logged.
  const byBucket = new Map<string, string[]>()
  for (const { bucket, path } of (data ?? []) as {
    bucket: string
    path: string
  }[])
    if (!byBucket.get(bucket)?.push(path)) byBucket.set(bucket, [path])
  for (const [bucket, paths] of byBucket)
    for (let i = 0; i < paths.length; i += FILES_AT_ONCE) {
      const { error: storageError } = await service.storage
        .from(bucket)
        .remove(paths.slice(i, i + FILES_AT_ONCE))
      if (storageError)
        console.error(`Files left behind in ${bucket}:`, storageError)
    }

  return NextResponse.json({ success: true })
}
