import type { User } from '@supabase/supabase-js'

export type AuthUser = {
  id: string
  email: string | null
  fullName: string | null
  avatarUrl: string | null
}

export function toAuthUser(user: User | null): AuthUser | null {
  if (!user) return null
  const metadata = user.user_metadata ?? {}
  return {
    id: user.id,
    email: user.email ?? null,
    fullName:
      // What they called themselves here (lib/auth/myName.ts).
      (metadata.display_name as string | undefined) ||
      (metadata.full_name as string | undefined) ||
      (metadata.name as string | undefined) ||
      null,
    avatarUrl:
      // Their own photo (lib/auth/myPhoto.ts), or '' once they took it away.
      ((metadata.photo_url ?? metadata.avatar_url) as string | undefined) ||
      null,
  }
}
