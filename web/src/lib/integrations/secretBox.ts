import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// Encrypts what an outside service gave us for safekeeping (OAuth tokens), so
// that a copy of the database is not enough to use it. AES-256-GCM: a changed
// or swapped value does not open. Server only.

const VERSION = 'v1'

// 32 random bytes in base64, as `openssl rand -base64 32` prints them.
function key(): Buffer | null {
  const bytes = Buffer.from(
    process.env.INTEGRATION_ENCRYPTION_KEY ?? '',
    'base64',
  )
  return bytes.length === 32 ? bytes : null
}

export const canKeepSecrets = () => key() !== null

// `context` says whose secret it is and what for. It is not stored: opening
// asks for it again, so one person's token cannot be put in another's row.
export function sealSecret(text: string, context: string): string {
  const secret = key()
  if (!secret) throw new Error('INTEGRATION_ENCRYPTION_KEY is not configured')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', secret, iv)
  cipher.setAAD(Buffer.from(context))
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return [VERSION, iv, cipher.getAuthTag(), body]
    .map(part => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.')
}

// null when it cannot be opened: another key, another context, or damaged.
export function openSecret(
  sealed: string | null | undefined,
  context: string,
): string | null {
  const secret = key()
  const [version, iv, tag, body] = (sealed ?? '').split('.')
  if (!secret || version !== VERSION || !iv || !tag || body === undefined)
    return null
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      secret,
      Buffer.from(iv, 'base64url'),
      { authTagLength: 16 },
    )
    decipher.setAAD(Buffer.from(context))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([
      decipher.update(Buffer.from(body, 'base64url')),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    return null
  }
}
