'use client'

import { useEffect, useMemo, useState } from 'react'
import { linksIn } from '@/lib/messages/format'
import type { LinkPreview as Preview } from '@/lib/messages/linkPreview'
import type { Message } from '@/lib/messages/messages'

const known = new Map<string, Promise<Preview | null>>()

// Opening some links does something: a sign-in or a password link works once.
const ONCE =
  /[?&#/](token|code|key|sig|signature|secret|password|otp|invite|reset|confirm|verify|magic|unsubscribe)\b/i

function previewOf(messageId: string, url: string) {
  let preview = known.get(url)
  if (!preview) {
    preview = fetch(
      `/api/link-preview?message=${messageId}&url=${encodeURIComponent(url)}`,
    )
      .then(async response =>
        response.ok
          ? ((await response.json()) as { preview: Preview | null }).preview
          : null,
      )
      .catch(() => null)
    known.set(url, preview)
  }
  return preview
}

// What the first link in a message leads to. Without its picture: loading that
// would tell the other site who reads the message.
export function LinkPreview({ message }: { message: Message }) {
  const url = useMemo(
    () => linksIn(message.body).find(link => !ONCE.test(link)) ?? null,
    [message.body],
  )
  const [preview, setPreview] = useState<Preview | null>(null)
  useEffect(() => {
    setPreview(null)
    if (!url) return
    let cancelled = false
    void previewOf(message.id, url).then(found => {
      if (!cancelled) setPreview(found)
    })
    return () => {
      cancelled = true
    }
  }, [url, message.id])

  if (!url || !preview) return null
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-1.5 block max-w-sm rounded-xl border border-line border-l-[3px] border-l-[var(--ws-accent,#375b4b)] bg-surface px-3 py-2 transition hover:bg-slate-50"
    >
      <span className="block truncate text-[10px] text-muted">
        {preview.site}
      </span>
      <span className="block truncate text-xs font-semibold text-ink">
        {preview.title}
      </span>
      {preview.description && (
        <span className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted">
          {preview.description}
        </span>
      )}
    </a>
  )
}
