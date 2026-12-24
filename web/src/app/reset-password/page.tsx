import type { Metadata } from 'next'
import { ResetPassword } from '@/components/auth/ResetPassword'

// The address holds a one-time token: keep it out of search engines and out of
// the Referer header.
export const metadata: Metadata = {
  title: 'Reset password | OnTask',
  robots: { index: false },
  referrer: 'no-referrer',
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string | string[] }>
}) {
  const { token_hash: tokenHash } = await searchParams
  return (
    <ResetPassword
      tokenHash={typeof tokenHash === 'string' ? tokenHash : null}
    />
  )
}
