import { randomBytes } from 'node:crypto'

// What ties a connection to the browser that started it. Slack gets the random
// `state` and nothing else; who started it, and for which workspace, stays in a
// cookie no script can read. The callback goes by the cookie, and still checks
// that this person may manage that workspace.
export type SlackHandshake = {
  state: string
  userId: string
  workspaceId: string
  startedAt: number
}

export const SLACK_HANDSHAKE_COOKIE = 'ontask-slack-handshake'
const SECONDS = 15 * 60
export const SLACK_HANDSHAKE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/integrations/slack/oauth',
  maxAge: SECONDS,
}

export const newSlackHandshake = (
  userId: string,
  workspaceId: string,
): SlackHandshake => ({
  state: randomBytes(24).toString('base64url'),
  userId,
  workspaceId,
  startedAt: Date.now(),
})

export const writeSlackHandshake = (handshake: SlackHandshake) =>
  Buffer.from(JSON.stringify(handshake)).toString('base64url')

// The handshake this `state` belongs to; null when this browser did not start
// it, or did so too long ago.
export function readSlackHandshake(
  cookie: string | undefined,
  state: string,
): SlackHandshake | null {
  try {
    const handshake: SlackHandshake | null = JSON.parse(
      Buffer.from(cookie ?? '', 'base64url').toString('utf8'),
    )
    return handshake?.state === state &&
      Date.now() - handshake.startedAt <= SECONDS * 1000
      ? handshake
      : null
  } catch {
    return null
  }
}
