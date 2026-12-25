import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { saveConnection } from '@/lib/integrations/google/connection'
import {
  HANDSHAKE_CONTEXT,
  HANDSHAKE_COOKIE,
  HANDSHAKE_SECONDS,
  Handshake,
  baseUrl,
  exchangeCode,
  pageToReturnTo,
} from '@/lib/integrations/google/oauth'
import { openSecret } from '@/lib/integrations/secretBox'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'

function readHandshake(sealed: string | undefined): Handshake | null {
  try {
    return JSON.parse(openSecret(sealed, HANDSHAKE_CONTEXT) ?? 'null')
  } catch {
    return null
  }
}

// Where Google sends the person back to.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const handshake = readHandshake(
    (await cookies()).get(HANDSHAKE_COOKIE)?.value,
  )
  const back = (result: 'connected' | 'cancelled' | 'failed') => {
    const page = new URL(pageToReturnTo(handshake?.next ?? null), baseUrl())
    page.searchParams.set('google', result)
    const response = NextResponse.redirect(page)
    response.cookies.set(HANDSHAKE_COOKIE, '', {
      path: '/api/integrations/google',
      maxAge: 0,
    })
    return response
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (
    !user ||
    !handshake ||
    handshake.userId !== user.id ||
    handshake.state !== params.get('state') ||
    Date.now() - handshake.startedAt > HANDSHAKE_SECONDS * 1000
  )
    return back('failed')
  if (params.get('error')) return back('cancelled')
  const code = params.get('code')
  if (!code) return back('failed')

  try {
    const tokens = await exchangeCode(code, handshake.verifier)
    await saveConnection(createServiceRoleClient(), user.id, tokens)
    return back('connected')
  } catch (error) {
    console.error('[Google] Connecting failed:', error)
    return back('failed')
  }
}
