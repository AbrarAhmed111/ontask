import type { SupabaseClient } from '@supabase/supabase-js'
import { GoogleUnauthorized } from '@/lib/integrations/google/api'
import {
  accessToken,
  expireConnection,
} from '@/lib/integrations/google/connection'

const REASONS = {
  not_connected: 'Connect Google first.',
  expired: 'Google signed OnTask out. Connect again in Settings.',
}

// Calls Google for somebody, or says what they have to do first (409).
export async function withToken<T>(
  service: SupabaseClient,
  userId: string,
  scope: string,
  call: (token: string) => Promise<T>,
): Promise<{ body: T | { error: string; reason: string }; status?: number }> {
  const access = await accessToken(service, userId, scope)
  if (access.token === null)
    return {
      body: { error: REASONS[access.reason], reason: access.reason },
      status: 409,
    }
  try {
    return { body: await call(access.token) }
  } catch (error) {
    if (!(error instanceof GoogleUnauthorized)) throw error
    // A token that should still work does not: the access was taken back.
    await expireConnection(service, userId)
    return { body: { error: REASONS.expired, reason: 'expired' }, status: 409 }
  }
}
