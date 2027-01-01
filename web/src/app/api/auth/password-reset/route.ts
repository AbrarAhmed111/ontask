import { NextResponse } from 'next/server'
import { sendMail, verifyMailer } from '@/lib/email/mailer'
import { buildPasswordResetEmail } from '@/lib/email/templates/passwordResetEmail'
import { mayRequest } from '@/lib/requestLimit'
import { createServiceRoleClient } from '@/lib/supabase/service'

// Emails a password reset link.
//
// OnTask sends it instead of Supabase (auth.resetPasswordForEmail) because that
// link only works in the browser that asked for it, and because Supabase's
// built-in sender only delivers to the project's own team. The link here carries
// its own one-time token, which /reset-password hands to Supabase together with
// the new password.
//
// Anyone can call this, so the answer never tells whether an address has an
// account: not in its content, and not in how long it takes.

const COOLDOWN_MS = 60_000
const MIN_RESPONSE_MS = 3_000
// For one address on the internet, whatever email addresses it names.
const MOST_PER_HOUR = 10
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// In production the address comes from the configuration only. Taken from the
// request, a forged Host header could put another site into a real reset email.
function linkOrigin(request: Request): string | null {
  if (process.env.NODE_ENV !== 'production') return new URL(request.url).origin
  return process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/+$/, '') || null
}

async function sendResetLink(
  supabase: ReturnType<typeof createServiceRoleClient>,
  email: string,
  origin: string,
) {
  const { data: profiles, error: profileError } = await supabase
    .from('profiles')
    .select('id')
    .eq('email', email)
    .limit(1)
  if (profileError) throw profileError
  if (!profiles?.length) return

  // A new link replaces the last one, so a second request within a minute (a
  // double click, or somebody else asking) must not touch a link just sent.
  const { data: account, error: accountError } =
    await supabase.auth.admin.getUserById(profiles[0].id)
  if (accountError) throw accountError
  const lastSent = account.user?.recovery_sent_at
  if (lastSent && Date.now() - Date.parse(lastSent) < COOLDOWN_MS) return

  const { data: link, error: linkError } =
    await supabase.auth.admin.generateLink({ type: 'recovery', email })
  if (linkError) throw linkError

  const token = encodeURIComponent(link.properties.hashed_token)
  await sendMail({
    to: email,
    ...buildPasswordResetEmail({
      resetUrl: `${origin}/reset-password?token_hash=${token}`,
    }),
  })
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const email =
    typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!EMAIL.test(email)) {
    return NextResponse.json(
      { error: 'Enter a valid email address.' },
      { status: 400 },
    )
  }

  // Checked before looking at the account, so everyone gets this same answer.
  const origin = linkOrigin(request)
  let supabase: ReturnType<typeof createServiceRoleClient>
  try {
    if (!origin) throw new Error('NEXT_PUBLIC_BASE_URL is not configured')
    supabase = createServiceRoleClient()
    await verifyMailer()
  } catch (error) {
    console.error('Password reset emails are unavailable:', error)
    return NextResponse.json(
      { error: 'OnTask can’t send emails right now. Try again later.' },
      { status: 503 },
    )
  }

  if (
    !(await mayRequest(
      supabase,
      request,
      'password-reset',
      MOST_PER_HOUR,
      3600,
    ))
  )
    return NextResponse.json(
      { error: 'Too many tries from here. Try again in an hour.' },
      { status: 429 },
    )

  await Promise.all([
    sendResetLink(supabase, email, origin).catch(error =>
      console.error('Failed to send a password reset link:', error),
    ),
    new Promise(resolve => setTimeout(resolve, MIN_RESPONSE_MS)),
  ])
  return NextResponse.json({ success: true })
}
