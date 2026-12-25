import { NextResponse } from 'next/server'
import {
  HANDSHAKE_CONTEXT,
  HANDSHAKE_COOKIE,
  HANDSHAKE_SECONDS,
  baseUrl,
  consentUrl,
  googleIsSetUp,
  newHandshake,
  pageToReturnTo,
} from '@/lib/integrations/google/oauth'
import { sealSecret } from '@/lib/integrations/secretBox'
import { createClient } from '@/lib/supabase/server'

// Sends the person to Google to say yes. What comes back is only accepted in
// this browser: the state is random and kept in a cookie no script can read.
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${baseUrl()}/`)
  const next = pageToReturnTo(new URL(request.url).searchParams.get('next'))
  if (!googleIsSetUp()) return NextResponse.redirect(`${baseUrl()}${next}`)

  const handshake = newHandshake(user.id, next)
  const response = NextResponse.redirect(consentUrl(handshake))
  response.cookies.set(
    HANDSHAKE_COOKIE,
    sealSecret(JSON.stringify(handshake), HANDSHAKE_CONTEXT),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/integrations/google',
      maxAge: HANDSHAKE_SECONDS,
    },
  )
  return response
}
