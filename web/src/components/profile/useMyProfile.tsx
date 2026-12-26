'use client'

import { ReactNode, useState } from 'react'
import { AccountProfile } from '@/components/profile/AccountProfile'
import { useOpenProfile } from '@/components/profile/ProfileContext'
import { useOptionalWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import type { AuthUser } from '@/hooks/useAuth'

// Opens the signed-in person's own profile: the one their team sees, or that of
// their account where there is no team. `dialog` goes on the page.
export function useMyProfile(user: AuthUser): {
  open: () => void
  dialog: ReactNode
} {
  const openMember = useOpenProfile(user.id)
  const detail = useOptionalWorkspaceDetail()
  const [isOpen, setIsOpen] = useState(false)
  return {
    open: openMember ?? (() => setIsOpen(true)),
    dialog: isOpen && (
      <AccountProfile
        user={user}
        onSaveName={detail?.updateMyName}
        onClose={() => setIsOpen(false)}
      />
    ),
  }
}
