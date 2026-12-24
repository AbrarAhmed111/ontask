// Supabase sends the user back to the site with an error instead of a session
// when an emailed link can't be used: an expired or already-used reset link
// arrives as `error_code=otp_expired`. PKCE puts the params in the query string,
// the implicit flow in the hash, so both are checked.
//
// Returns the message to show, or null when the URL carries no auth error.
export function readAuthLinkError(search: string, hash: string): string | null {
  const query = new URLSearchParams(search)
  const fragment = new URLSearchParams(hash.replace(/^#/, ''))
  const code = query.get('error_code') ?? fragment.get('error_code')
  const error = query.get('error') ?? fragment.get('error')
  if (!code && !error) return null
  if (code === 'otp_expired') {
    return 'That link has expired or was already used. Request a new one.'
  }
  return 'That sign-in link could not be used. Try again.'
}

// The keys the auth link error came in on, so the caller can remove only
// those and leave everything else in the URL (e.g. an invitation's params).
export const AUTH_LINK_ERROR_PARAMS = [
  'error',
  'error_code',
  'error_description',
] as const
