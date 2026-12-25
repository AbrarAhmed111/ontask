import type { SupabaseClient } from '@supabase/supabase-js'
import type { GoogleStatus } from '@/lib/google/meetings'
import {
  CALENDAR_SCOPE,
  GoogleRefused,
  GoogleTokens,
  MEET_SCOPE,
  googleIsSetUp,
  refreshTokens,
  revokeToken,
} from '@/lib/integrations/google/oauth'
import { openSecret, sealSecret } from '@/lib/integrations/secretBox'

// A person's connection to Google. `service` is always the service-role client:
// nobody signed in can read the table. Every call names the person, who the
// route has checked first.

const TABLE = 'google_connections'
// Refreshed a little early, so it does not run out on the way.
const EARLY_MS = 60_000

const context = (userId: string, what: 'refresh' | 'access') =>
  `google:${what}:${userId}`

type Row = {
  google_email: string
  scopes: string[]
  refresh_token: string | null
  access_token: string | null
  access_token_expires_at: string | null
  status: 'connected' | 'expired'
}

const read = async (service: SupabaseClient, userId: string) => {
  const { data, error } = await service
    .from(TABLE)
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error(`Couldn't read the connection: ${error.message}`)
  return data as Row | null
}

const change = async (
  service: SupabaseClient,
  userId: string,
  values: Record<string, unknown>,
) => {
  const { error } = await service
    .from(TABLE)
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
  if (error) throw new Error(`Couldn't save the connection: ${error.message}`)
}

export async function googleStatus(
  service: SupabaseClient,
  userId: string,
): Promise<GoogleStatus> {
  if (!googleIsSetUp()) return { available: false, connection: null }
  const row = await read(service, userId)
  return {
    available: true,
    connection: row && {
      email: row.google_email,
      expired: row.status === 'expired',
      calendar: row.scopes.includes(CALENDAR_SCOPE),
      meet: row.scopes.includes(MEET_SCOPE),
    },
  }
}

export async function saveConnection(
  service: SupabaseClient,
  userId: string,
  tokens: GoogleTokens,
): Promise<void> {
  if (!tokens.refreshToken) throw new Error('Google sent no refresh token')
  const { error } = await service.from(TABLE).upsert({
    user_id: userId,
    google_email: tokens.email ?? 'Google account',
    scopes: tokens.scopes,
    refresh_token: sealSecret(tokens.refreshToken, context(userId, 'refresh')),
    access_token: sealSecret(tokens.accessToken, context(userId, 'access')),
    access_token_expires_at: tokens.expiresAt,
    status: 'connected',
    updated_at: new Date().toISOString(),
  })
  if (error) throw new Error(`Couldn't save the connection: ${error.message}`)
}

// Something to call Google with, or why there is nothing.
export async function accessToken(
  service: SupabaseClient,
  userId: string,
  scope: string,
): Promise<
  { token: string } | { token: null; reason: 'not_connected' | 'expired' }
> {
  const row = googleIsSetUp() ? await read(service, userId) : null
  if (!row || !row.scopes.includes(scope))
    return { token: null, reason: 'not_connected' }
  if (row.status === 'expired') return { token: null, reason: 'expired' }

  const kept = openSecret(row.access_token, context(userId, 'access'))
  if (
    kept &&
    Date.parse(row.access_token_expires_at ?? '') - EARLY_MS > Date.now()
  )
    return { token: kept }

  const refresh = openSecret(row.refresh_token, context(userId, 'refresh'))
  try {
    // Cannot be opened: the key was changed. Only connecting again helps.
    if (!refresh) throw new GoogleRefused('unreadable')
    const tokens = await refreshTokens(refresh)
    await change(service, userId, {
      access_token: sealSecret(tokens.accessToken, context(userId, 'access')),
      access_token_expires_at: tokens.expiresAt,
      // Google may replace it at any time.
      ...(tokens.refreshToken && {
        refresh_token: sealSecret(
          tokens.refreshToken,
          context(userId, 'refresh'),
        ),
      }),
    })
    return { token: tokens.accessToken }
  } catch (error) {
    if (!(error instanceof GoogleRefused)) throw error
    await expireConnection(service, userId)
    return { token: null, reason: 'expired' }
  }
}

export const expireConnection = (service: SupabaseClient, userId: string) =>
  change(service, userId, {
    status: 'expired',
    refresh_token: null,
    access_token: null,
    access_token_expires_at: null,
  })

export async function disconnect(
  service: SupabaseClient,
  userId: string,
): Promise<void> {
  const row = await read(service, userId)
  if (!row) return
  const token =
    openSecret(row.refresh_token, context(userId, 'refresh')) ??
    openSecret(row.access_token, context(userId, 'access'))
  const { error } = await service.from(TABLE).delete().eq('user_id', userId)
  if (error) throw new Error(`Couldn't disconnect: ${error.message}`)
  // Ours is gone already; the person can also take it back at Google.
  if (token)
    await revokeToken(token).catch(problem =>
      console.warn('[Google] Revoking failed:', problem),
    )
}
