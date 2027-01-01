import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

export type AiUse = 'ask' | 'suggest' | 'draft' | 'report' | 'live'

// Counts one use of the AI for the caller (take_ai_use): null when it may go
// ahead, or the answer that says why not. `supabase` carries the caller's
// session, so this is also where somebody who is no member is turned away.
export async function refuseAiUse(
  supabase: SupabaseClient,
  workspaceId: string,
  kind: AiUse,
): Promise<NextResponse | null> {
  const { data, error } = await supabase.rpc('take_ai_use', {
    p_workspace_id: workspaceId,
    p_kind: kind,
  })
  if (data === 'ok') return null
  if (data === 'off')
    return NextResponse.json(
      { error: 'AI features are turned off in this workspace.' },
      { status: 403 },
    )
  if (data === 'limit')
    return NextResponse.json(
      { error: 'That is all for this hour. Try again in a while.' },
      { status: 429 },
    )
  // 22P02: not an id at all.
  if (error?.code === '42501' || error?.code === '22P02')
    return NextResponse.json(
      { error: 'Not a member of this workspace.' },
      { status: 403 },
    )
  console.error('[ai] counting a use failed:', error)
  return NextResponse.json({ error: NOT_AVAILABLE }, { status: 500 })
}

export const NOT_AVAILABLE =
  'The AI is not available right now. Try again in a moment.'
