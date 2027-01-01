import type { SupabaseClient } from '@supabase/supabase-js'
import { mailerConfigured, sendMail } from '@/lib/email/mailer'

// Addresses and ids say who ran into it, and make one error look like many.
export const withoutPersonalData = (text: string) =>
  text
    .replace(/[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi, '[email]')
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      '[id]',
    )
    .replace(/([?&#][^=\s]+)=[^&\s]+/g, '$1=…')

export async function recordAppError(
  service: SupabaseClient,
  source: 'server' | 'browser',
  message: string,
  place: string | null,
) {
  const { error } = await service.rpc('record_app_error', {
    p_source: source,
    p_message: withoutPersonalData(message),
    p_place: place && withoutPersonalData(place),
  })
  if (error) console.error('Recording an error failed:', error)
}

type AppError = {
  source: string
  message: string
  place: string | null
  happened: number
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)

// Emails ERROR_ALERT_EMAIL about the errors people ran into: at most one email
// an hour. Without that setting the errors only wait in the database.
export async function sendErrorAlerts(service: SupabaseClient) {
  const to = process.env.ERROR_ALERT_EMAIL
  if (!to || !mailerConfigured()) return 0
  const { data, error } = await service.rpc('claim_app_errors')
  if (error) throw error
  const errors = (data ?? []) as AppError[]
  if (!errors.length) return 0
  const lines = errors.map(
    one =>
      `${one.happened}× ${one.message} (${one.source}${one.place ? `, ${one.place}` : ''})`,
  )
  await sendMail({
    to,
    subject: `OnTask: ${errors.length} error${errors.length === 1 ? '' : 's'} people ran into`,
    text: lines.join('\n'),
    html: `<ul>${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`,
  })
  return errors.length
}
