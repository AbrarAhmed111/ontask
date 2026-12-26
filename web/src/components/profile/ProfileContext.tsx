'use client'

import {
  MouseEvent,
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react'
import { MemberProfile } from '@/components/profile/MemberProfile'
import type { WorkspaceMember } from '@/types/workspace'

type Profiles = {
  mayOpen: (userId: string) => boolean
  open: (userId: string) => void
}

const ProfileContext = createContext<Profiles | null>(null)

// Makes the people of a workspace open their profile when clicked. `members` is
// empty where there is nobody to look up (a Personal Workspace).
export function ProfileProvider({
  members,
  children,
}: {
  members: WorkspaceMember[]
  children: ReactNode
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const ids = useMemo(() => new Set(members.map(m => m.userId)), [members])
  const value = useMemo<Profiles>(
    () => ({ mayOpen: id => ids.has(id), open: setOpenId }),
    [ids],
  )
  const close = useCallback(() => setOpenId(null), [])
  // Looked up again on every render, so that it follows the member as they are
  // now and goes away with them.
  const member = members.find(m => m.userId === openId)
  return (
    <ProfileContext.Provider value={value}>
      {children}
      {member && (
        <MemberProfile key={member.userId} member={member} onClose={close} />
      )}
    </ProfileContext.Provider>
  )
}

// Opens this person's profile. Undefined for somebody who has none here: a
// client, somebody who left, or anyone outside of a workspace.
export function useOpenProfile(
  userId: string | null | undefined,
): (() => void) | undefined {
  const profiles = useContext(ProfileContext)
  if (!profiles || !userId || !profiles.mayOpen(userId)) return undefined
  return () => profiles.open(userId)
}

// A person's picture or name, which opens their profile where there is one.
export function PersonButton({
  userId,
  name,
  title,
  className,
  children,
}: {
  userId: string | null | undefined
  // Whose profile it is, for a screen reader.
  name: string
  title?: string
  className?: string
  children: ReactNode
}) {
  const openProfile = useOpenProfile(userId)
  if (!openProfile && !className && !title) return <>{children}</>
  if (!openProfile)
    return (
      <span title={title} className={className}>
        {children}
      </span>
    )
  return (
    <button
      type="button"
      title={title}
      aria-label={`Profile of ${name}`}
      onClick={(event: MouseEvent) => {
        // It can be on a card that opens something else.
        event.stopPropagation()
        openProfile()
      }}
      className={`text-left transition hover:opacity-80 ${className ?? ''}`}
    >
      {children}
    </button>
  )
}
