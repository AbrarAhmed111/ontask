import { CHAT_BUCKET } from '@/lib/messages/files'
import { createClient } from '@/lib/supabase/client'

export type UploadResult = { ok: true } | { ok: false; network: boolean }

// Straight to Storage's own address, because the Supabase client does not say
// how far an upload is. The policies on storage.objects decide whether it may.
export async function uploadChatFile(
  path: string,
  file: File,
  onProgress: (share: number) => void,
  signal: AbortSignal,
): Promise<UploadResult> {
  const { data } = await createClient().auth.getSession()
  const token = data.session?.access_token
  if (!token) return { ok: false, network: false }
  return new Promise(resolve => {
    const request = new XMLHttpRequest()
    const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/${CHAT_BUCKET}/${path
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`
    request.open('POST', url)
    request.setRequestHeader('Authorization', `Bearer ${token}`)
    request.setRequestHeader(
      'apikey',
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    )
    request.setRequestHeader(
      'Content-Type',
      file.type || 'application/octet-stream',
    )
    request.setRequestHeader('x-upsert', 'false')
    request.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(event.loaded / event.total)
    }
    request.onload = () => {
      // 409, or 400 that says so: it arrived before the answer was lost.
      const already = /"(?:409|Duplicate)"|already exists/i.test(
        request.responseText,
      )
      resolve(
        (request.status >= 200 && request.status < 300) || already
          ? { ok: true }
          : { ok: false, network: request.status >= 500 },
      )
    }
    request.onerror = () => resolve({ ok: false, network: true })
    request.onabort = () => resolve({ ok: false, network: false })
    signal.addEventListener('abort', () => request.abort(), { once: true })
    request.send(file)
  })
}
