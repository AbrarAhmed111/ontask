import { CHAT_BUCKET } from '@/lib/messages/files'
import { createClient } from '@/lib/supabase/client'

// A short-lived address for a file: the database gives one only to somebody who
// may read the message it is in. Kept a little less long than it is valid.
const SECONDS = 600
const urls = new Map<string, { url: Promise<string | null>; until: number }>()

export function chatFileUrl(path: string): Promise<string | null> {
  const known = urls.get(path)
  if (known && known.until > Date.now()) return known.url
  const url = createClient()
    .storage.from(CHAT_BUCKET)
    .createSignedUrl(path, SECONDS)
    .then(
      ({ data }) => data?.signedUrl ?? null,
      () => null,
    )
    .then(result => {
      if (!result) urls.delete(path)
      return result
    })
  urls.set(path, { url, until: Date.now() + (SECONDS - 60) * 1000 })
  return url
}

// Another one, for a file that has been on screen for longer than its address
// is valid.
export function renewedFileUrl(path: string): Promise<string | null> {
  urls.delete(path)
  return chatFileUrl(path)
}

// When somebody signs out or a conversation is closed to them.
export const forgetFileUrls = () => urls.clear()

export async function downloadChatFile(
  path: string,
  name: string,
): Promise<boolean> {
  const { data } = await createClient()
    .storage.from(CHAT_BUCKET)
    .createSignedUrl(path, 60, { download: name })
  if (!data?.signedUrl) return false
  const link = document.createElement('a')
  link.href = data.signedUrl
  link.download = name
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  return true
}
