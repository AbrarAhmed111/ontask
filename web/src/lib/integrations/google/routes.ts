import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'

const answer = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    // One person's calendar, never anybody else's.
    headers: { 'cache-control': 'private, no-store' },
  })

// What every Google route begins with: who is asking, and a last resort for
// what goes wrong, without telling the browser what that was.
export async function forSignedIn(
  run: (person: {
    userId: string
    service: SupabaseClient
  }) => Promise<{ body: unknown; status?: number }>,
): Promise<NextResponse> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return answer({ error: 'Unauthorized' }, 401)
  try {
    const { body, status } = await run({
      userId: user.id,
      service: createServiceRoleClient(),
    })
    return answer(body, status)
  } catch (error) {
    console.error('[Google]', error)
    return answer({ error: 'Google could not be reached. Try again.' }, 502)
  }
}
