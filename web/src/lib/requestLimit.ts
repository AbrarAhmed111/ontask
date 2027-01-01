import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

// Whether the address this request comes from may do `what` once more. The
// address is hashed: nothing here needs to know it. When the count cannot be
// kept the request goes ahead: a broken counter must not lock everybody out.
export async function mayRequest(
  service: SupabaseClient,
  request: Request,
  what: string,
  limit: number,
  seconds: number,
): Promise<boolean> {
  // Set by the host (Vercel) itself, over whatever the caller sent.
  const address =
    request.headers.get('x-real-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    'unknown'
  const { data, error } = await service.rpc('take_request', {
    p_key: createHash('sha256').update(`${what}|${address}`).digest('hex'),
    p_limit: limit,
    p_seconds: seconds,
  })
  if (error) console.error('Counting a request failed:', error)
  return data !== false
}
