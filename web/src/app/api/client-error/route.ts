import { recordAppError } from '@/lib/errors/appErrors'
import { mayRequest } from '@/lib/requestLimit'
import { createServiceRoleClient } from '@/lib/supabase/service'

// An error in somebody's browser. Anybody can send one, so few are taken from
// one address and only short text is kept.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const done = new Response(null, { status: 204 })
  if (typeof body?.message !== 'string' || !body.message.trim()) return done
  const service = createServiceRoleClient()
  if (!(await mayRequest(service, request, 'client-error', 20, 3600)))
    return done
  await recordAppError(
    service,
    'browser',
    body.message.slice(0, 300),
    typeof body.place === 'string' ? body.place.slice(0, 200) : null,
  )
  return done
}
