export const MIN_PASSWORD_LENGTH = 8

// What is wrong with a newly chosen password, or null when it can be used.
export function newPasswordProblem(
  password: string,
  confirmation: string,
): string | null {
  if (password !== confirmation) return 'Passwords do not match.'
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
  return null
}

// Asks OnTask to email a reset link. Returns the message to show when that was
// not possible, or null. It never says whether the address has an account.
export async function requestPasswordReset(
  email: string,
): Promise<string | null> {
  try {
    const response = await fetch('/api/auth/password-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    if (response.ok) return null
    const body = await response.json().catch(() => null)
    return body?.error ?? 'Could not send the reset link. Try again.'
  } catch {
    return 'Could not reach OnTask. Check your connection and try again.'
  }
}
