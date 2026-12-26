// Files in messages. They are in the private bucket `chat-files`; whoever may
// read a message may read its files (20270102120000_chat.sql).
import { storageFileName } from '@/lib/resources'

export const CHAT_BUCKET = 'chat-files'
export const MAX_FILES = 10
// The bucket's own limit.
export const MAX_FILE_BYTES = 50 * 1024 * 1024

export type ChatFile = {
  path: string
  name: string
  type: string
  size: number
  // Of a voice message, in seconds.
  duration: number | null
}

export type FileRow = {
  path: string
  name: string
  type?: string
  size?: number
  duration?: number
}

export const rowToFile = (row: FileRow): ChatFile => ({
  path: row.path,
  name: row.name,
  type: row.type ?? '',
  size: row.size ?? 0,
  duration: row.duration ?? null,
})

// One chosen on this device.
export type LocalFile = {
  id: string
  file: File
  duration: number | null
  // 0 to 1, and 'done' once it is in the bucket.
  progress: number
  done: boolean
}

export const localFile = (
  file: File,
  duration: number | null = null,
): LocalFile => ({
  id: crypto.randomUUID(),
  file,
  duration,
  progress: 0,
  done: false,
})

// '{conversation}/{message}/{sender}/{file}': the policies read all of it.
export const chatFilePath = (
  conversationId: string,
  messageId: string,
  userId: string,
  file: LocalFile,
) =>
  `${conversationId}/${messageId}/${userId}/${file.id}-${storageFileName(file.file.name)}`

export type FileShape = 'image' | 'video' | 'audio' | 'pdf' | 'other'

// What the browser itself can show. Nothing that can carry a script is: an SVG
// or a web page is only ever downloaded.
export function fileShape(file: Pick<ChatFile, 'type'>): FileShape {
  const type = file.type.toLowerCase().split(';')[0]
  if (/^image\/(png|jpe?g|gif|webp|avif|bmp)$/.test(type)) return 'image'
  if (/^video\/(mp4|webm|ogg|quicktime)$/.test(type)) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (type === 'application/pdf') return 'pdf'
  return 'other'
}

// The ones that can go along, and what to say about the others.
export function acceptFiles(
  files: File[],
  already: number,
): { accepted: File[]; problem: string | null } {
  const tooLarge = files.filter(file => file.size > MAX_FILE_BYTES)
  const empty = files.filter(file => file.size === 0)
  const fine = files.filter(
    file => file.size > 0 && file.size <= MAX_FILE_BYTES,
  )
  const accepted = fine.slice(0, Math.max(0, MAX_FILES - already))
  const problem = tooLarge.length
    ? `${tooLarge[0].name} is larger than 50 MB.`
    : empty.length
      ? `${empty[0].name} is empty.`
      : accepted.length < fine.length
        ? `Send up to ${MAX_FILES} files at a time.`
        : null
  return { accepted, problem }
}

// Whole seconds that have passed, as every clock counts them. The little bit
// more makes up for how a computer keeps fractions.
export function durationLabel(seconds: number): string {
  const whole = Math.floor(seconds + 0.001)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
