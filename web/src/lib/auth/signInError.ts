import { AuthError, isAuthRetryableFetchError } from '@supabase/supabase-js'

// What went wrong while signing in or up, and what to do about it. Anything
// not listed keeps Supabase's own words.
const MESSAGES: Record<string, string> = {
  invalid_credentials: 'That email and password don’t match. Try again.',
  email_not_confirmed:
    'Confirm your email first: open the link we sent when you signed up.',
  user_already_exists: 'That email already has an account. Sign in instead.',
  email_exists: 'That email already has an account. Sign in instead.',
  over_request_rate_limit:
    'Too many tries. Wait a few minutes, then try again.',
  over_email_send_rate_limit:
    'Too many emails sent. Wait a few minutes, then try again.',
}

export function signInErrorText(error: AuthError): string {
  if (isAuthRetryableFetchError(error))
    return 'Could not reach OnTask. Check your connection and try again.'
  return MESSAGES[error.code ?? ''] ?? error.message
}
