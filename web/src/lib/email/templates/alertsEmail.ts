import {
  notificationBody,
  notificationHref,
} from '@/lib/workspaceNotifications'
import { PERSONAL_WORKSPACE_PATH } from '@/lib/workspaces'
import type { NotificationWithWorkspace } from '@/types/workspace'

// What is still unread, in one email. Same table layout, inline styles and
// colours as invitationEmail.ts (see there for why).

const SHOWN = 12

// Titles, bodies and names are what people typed.
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const shorten = (value: string, length: number) =>
  value.length > length ? `${value.slice(0, length - 1).trimEnd()}…` : value

export function buildAlertsEmail({
  notifications,
  origin,
}: {
  // Newest first, at least one.
  notifications: NotificationWithWorkspace[]
  origin: string
}) {
  const font = 'font-family: Arial, Helvetica, sans-serif;'
  const items = notifications.slice(0, SHOWN).map(notification => ({
    title: shorten(notification.title, 150),
    body: shorten(notificationBody(notification) ?? '', 300),
    where: notification.workspaceName,
    // Opening it marks it as read (components/alerts/AlertLinks.tsx).
    url: `${origin}${notificationHref(notification)}#read=${encodeURIComponent(notification.id)}`,
  }))
  const more = notifications.length - items.length
  const settingsUrl = `${origin}${PERSONAL_WORKSPACE_PATH}/settings?notifications-settings`

  // A mail header: a line break in a title could add another header.
  const subject = (
    items.length === 1
      ? [items[0].title, items[0].body.split('\n')[0]]
          .filter(Boolean)
          .join(': ')
      : `${notifications.length} things are waiting for you in OnTask`
  ).replace(/[\r\n]+/g, ' ')

  const rows = items
    .map(
      item => `
          <tr>
            <td style="padding: 0 40px;">
              <a href="${escapeHtml(item.url)}" style="display: block; padding: 16px 0; border-top: 1px solid #dfe4dc; text-decoration: none;">
                <span style="display: block; ${font} font-size: 14px; line-height: 21px; font-weight: 700; color: #18221f;">${escapeHtml(item.title)}</span>
                ${item.body ? `<span style="display: block; ${font} font-size: 13px; line-height: 20px; color: #18221f;">${escapeHtml(item.body).replace(/\n/g, '<br />')}</span>` : ''}
                <span style="display: block; ${font} font-size: 12px; line-height: 20px; color: #626c66;">${escapeHtml(item.where)}</span>
              </a>
            </td>
          </tr>`,
    )
    .join('')

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin: 0; padding: 0; background: #f5f6f1;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #f5f6f1; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width: 560px; width: 100%; background: #fffefa; border-radius: 20px; border: 1px solid #dfe4dc; overflow: hidden;">
          <tr>
            <td style="background: #375b4b; padding: 28px 40px;">
              <span style="${font} font-size: 18px; font-weight: 800; color: #ffffff; letter-spacing: 0.02em;">OnTask</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px 40px 20px;">
              <h1 style="margin: 0; ${font} font-size: 20px; line-height: 28px; font-weight: 800; color: #18221f;">
                ${items.length === 1 ? 'This is waiting for you' : 'These are waiting for you'}
              </h1>
            </td>
          </tr>${rows}
          <tr>
            <td style="padding: 20px 40px 32px; border-top: 1px solid #dfe4dc;">
              <p style="margin: 0; ${font} font-size: 12px; line-height: 19px; color: #626c66;">
                ${more > 0 ? `And ${more} more in OnTask. ` : ''}You get this email because you had not read ${items.length === 1 ? 'it' : 'them'} in OnTask yet.
                <a href="${escapeHtml(settingsUrl)}" style="color: #375b4b;">Choose what you get by email</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const text = [
    ...items.map(item =>
      [item.title, item.body, item.where, item.url].filter(Boolean).join('\n'),
    ),
    more > 0 ? `And ${more} more in OnTask.` : null,
    `Choose what you get by email: ${settingsUrl}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  return { subject, html, text }
}
