import { createHash, randomBytes } from 'node:crypto'
import { canKeepSecrets } from '@/lib/integrations/secretBox'
import { PERSONAL_WORKSPACE_PATH } from '@/lib/workspaces'

// Google's web server flow, with PKCE.
// https://developers.google.com/identity/protocols/oauth2/web-server

export const CALENDAR_SCOPE =
  'https://www.googleapis.com/auth/calendar.events.readonly'
export const MEET_SCOPE =
  'https://www.googleapis.com/auth/meetings.space.created'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const GOOGLE_TIMEOUT_MS = 10_000

export const baseUrl = () =>
  (process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000').replace(
    /\/+$/,
    '',
  )
const redirectUri = () => `${baseUrl()}/api/integrations/google/callback`

function credentials() {
  const id = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID
  const secret = process.env.GOOGLE_CLIENT_SECRET
  return id && secret ? { id, secret } : null
}

export const googleIsSetUp = () => credentials() !== null && canKeepSecrets()

// What keeps a sign-in at Google tied to the browser that started it.
export type Handshake = {
  state: string
  verifier: string
  userId: string
  next: string
  startedAt: number
}
export const HANDSHAKE_COOKIE = 'ontask-google-handshake'
export const HANDSHAKE_SECONDS = 600
export const HANDSHAKE_CONTEXT = 'google-handshake'

export const newHandshake = (userId: string, next: string): Handshake => ({
  state: randomBytes(24).toString('base64url'),
  verifier: randomBytes(48).toString('base64url'),
  userId,
  next,
  startedAt: Date.now(),
})

// Only a page of this app: never a link that leads away from it.
export function pageToReturnTo(asked: string | null): string {
  const fallback = `${PERSONAL_WORKSPACE_PATH}/settings?integrations-settings`
  if (!asked || !/^\/workspaces(\/|$)/.test(asked)) return fallback
  try {
    const url = new URL(asked, 'https://ontask.invalid')
    return url.origin === 'https://ontask.invalid' &&
      /^\/workspaces(\/|$)/.test(url.pathname)
      ? `${url.pathname}${url.search}`
      : fallback
  } catch {
    return fallback
  }
}

export function consentUrl({ state, verifier }: Handshake): string {
  const params = new URLSearchParams({
    client_id: credentials()?.id ?? '',
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: ['openid', 'email', CALENDAR_SCOPE, MEET_SCOPE].join(' '),
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // A refresh token, also when they have connected before.
    access_type: 'offline',
    prompt: 'consent',
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
}

export type GoogleTokens = {
  accessToken: string
  expiresAt: string
  // Only the first time.
  refreshToken: string | null
  scopes: string[]
  email: string | null
}

export class GoogleRefused extends Error {}

// The address in an ID token that came straight from Google over TLS, which is
// why its signature does not have to be checked here.
function emailIn(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null
  try {
    const claims = JSON.parse(
      Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'),
    )
    return typeof claims.email === 'string' ? claims.email : null
  } catch {
    return null
  }
}

async function requestTokens(
  values: Record<string, string>,
): Promise<GoogleTokens> {
  const client = credentials()
  if (!client) throw new Error('Google is not configured')
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.id,
      client_secret: client.secret,
      ...values,
    }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    cache: 'no-store',
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    // The person took the access back, or it was not used for too long.
    if (body.error === 'invalid_grant') throw new GoogleRefused(body.error)
    throw new Error(
      `Google token request failed: ${body.error ?? response.status}`,
    )
  }
  if (typeof body.access_token !== 'string')
    throw new Error('Google sent no access token')
  return {
    accessToken: body.access_token,
    expiresAt: new Date(
      Date.now() + Number(body.expires_in ?? 0) * 1000,
    ).toISOString(),
    refreshToken:
      typeof body.refresh_token === 'string' ? body.refresh_token : null,
    scopes: typeof body.scope === 'string' ? body.scope.split(' ') : [],
    email: emailIn(body.id_token),
  }
}

export const exchangeCode = (code: string, verifier: string) =>
  requestTokens({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri(),
  })

export const refreshTokens = (refreshToken: string) =>
  requestTokens({ grant_type: 'refresh_token', refresh_token: refreshToken })

export async function revokeToken(token: string): Promise<void> {
  await fetch(REVOKE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  })
}
