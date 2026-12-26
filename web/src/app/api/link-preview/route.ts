import { NextResponse } from 'next/server'
import { linksIn } from '@/lib/messages/format'
import { loadLinkPreview } from '@/lib/messages/linkPreview'
import { createClient } from '@/lib/supabase/server'

export const maxDuration = 15

// The card under a link in a message. Only for a link in a message the asker can
// read, so this is no way to have our server fetch just anything.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const url = params.get('url') ?? ''
  const messageId = params.get('message') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(messageId) || !url || url.length > 2000)
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const supabase = await createClient()
  const { data: user } = await supabase.auth.getUser()
  if (!user.user)
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  const { data: message } = await supabase
    .from('messages')
    .select('body')
    .eq('id', messageId)
    .maybeSingle()
  if (!message || !linksIn(message.body as string).includes(url))
    return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const preview = await loadLinkPreview(url)
  return NextResponse.json(
    { preview },
    { headers: { 'Cache-Control': 'private, max-age=86400' } },
  )
}
