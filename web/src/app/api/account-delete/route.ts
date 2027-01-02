import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'

export const maxDuration = 60
const FILES_AT_ONCE = 1000

// Deletes the account of whoever asks. What they did for a team stays, without
// their name (forget_person in
// supabase/migrations/20270109120000_leaving_and_trash.sql).
export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  // Typed by hand, so that no stray request can do this.
  if (
    typeof body?.email !== 'string' ||
    body.email.trim().toLowerCase() !== user.email?.toLowerCase()
  )
    return NextResponse.json(
      { error: 'Type your email address to confirm.' },
      { status: 400 },
    )

  const service = createServiceRoleClient()
  const failed = () =>
    NextResponse.json(
      {
        error: "Couldn't delete your account. Nothing was changed. Try again.",
      },
      { status: 500 },
    )
  const { data: plan, error: planError } = await service.rpc(
    'account_delete_plan',
    { p_user_id: user.id },
  )
  if (planError || !plan) {
    console.error('account_delete_plan failed:', planError)
    return failed()
  }
  const { owned, files } = plan as {
    owned: string[]
    files: { bucket: string; path: string }[]
  }
  if (owned.length)
    return NextResponse.json(
      {
        error: `You own ${owned.join(', ')}. Hand ${owned.length === 1 ? 'it' : 'them'} over or delete ${owned.length === 1 ? 'it' : 'them'} first, in Settings.`,
      },
      { status: 409 },
    )

  const { error } = await service.auth.admin.deleteUser(user.id)
  if (error) {
    console.error('Deleting an account failed:', error)
    return failed()
  }

  // The account is gone by now, so a file that will not go is only logged.
  const paths = files.map(file => file.path)
  for (let i = 0; i < paths.length; i += FILES_AT_ONCE) {
    const { error: storageError } = await service.storage
      .from('workspace-resources')
      .remove(paths.slice(i, i + FILES_AT_ONCE))
    if (storageError) console.error('Files left behind:', storageError)
  }
  const photos = service.storage.from('avatars')
  const { data: mine } = await photos.list(user.id)
  if (mine?.length)
    await photos.remove(mine.map(({ name }) => `${user.id}/${name}`))
  return NextResponse.json({ success: true })
}
