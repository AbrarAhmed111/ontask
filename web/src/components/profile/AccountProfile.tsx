'use client'

import { useEffect, useState } from 'react'
import { Link } from '@/components/navigation/Link'
import { ChevronRight } from 'lucide-react'
import { MyPhoto } from '@/components/profile/MyPhoto'
import { MyData } from '@/components/profile/MyData'
import {
  EmailRow,
  ProfileSection,
  RoleBadge,
} from '@/components/profile/ProfileParts'
import { Avatar } from '@/components/ui/Avatar'
import { EditableLine } from '@/components/ui/EditableLine'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import type { AuthUser } from '@/hooks/useAuth'
import { MY_NAME_MAX, saveMyName } from '@/lib/auth/myName'
import { saveMyPhoto } from '@/lib/auth/myPhoto'
import { createClient } from '@/lib/supabase/client'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { workspacePath } from '@/lib/workspaces'
import type { WorkspaceRole } from '@/types/workspace'

type Membership = {
  id: string
  name: string
  slug: string
  workspace_members: { role: WorkspaceRole; job_title: string | null }[]
}

// My own profile where no team is around it: the Personal Workspace and the
// list of workspaces.
export function AccountProfile({
  user,
  onSaveName = name => saveMyName(user.id, name),
  onClose,
}: {
  user: AuthUser
  // Where something else on the page shows the name too.
  onSaveName?: (name: string) => ReturnType<typeof saveMyName>
  onClose: () => void
}) {
  const [memberships, setMemberships] = useState<Membership[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    void createClient()
      .from('workspaces')
      .select('id, name, slug, workspace_members!inner(role, job_title)')
      .eq('workspace_members.user_id', user.id)
      .eq('type', 'shared')
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setFailed(true)
        else setMemberships((data ?? []) as unknown as Membership[])
      })
    return () => {
      cancelled = true
    }
  }, [user.id])

  return (
    <Modal side title="My profile" onClose={onClose}>
      <div className="flex items-center gap-4">
        <MyPhoto
          hasPhoto={Boolean(user.avatarUrl)}
          onSave={file => saveMyPhoto(user.id, file)}
        >
          <Avatar
            person={user}
            className="h-[72px] w-[72px] shrink-0 text-2xl"
          />
        </MyPhoto>
        <div className="min-w-0 flex-1">
          <EditableLine
            value={user.fullName ?? ''}
            emptyText="Add your name"
            fieldLabel="Your name"
            buttonLabel="Change your name"
            maxLength={MY_NAME_MAX}
            isRequired
            className="text-lg font-bold tracking-tight text-ink"
            onSave={async name => {
              const result = await onSaveName(name)
              if (result.success) showSuccessToast('Name saved.')
              else showErrorToast(result.error)
              return result
            }}
          />
        </div>
      </div>
      {user.email && (
        <ProfileSection title="Contact">
          <EmailRow email={user.email} />
        </ProfileSection>
      )}
      <ProfileSection title="Workspaces">
        {failed ? (
          <p className="text-xs text-muted">
            Couldn&apos;t load your workspaces. Close this and try again.
          </p>
        ) : !memberships ? (
          <Skeleton className="h-14 rounded-xl" />
        ) : memberships.length === 0 ? (
          <p className="text-xs text-muted">
            You are not in a shared workspace yet.
          </p>
        ) : (
          <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line bg-surface">
            {memberships.map(({ id, name, slug, workspace_members: [me] }) => (
              <li key={id}>
                <Link
                  href={workspacePath({ slug })}
                  onClick={onClose}
                  className="flex items-center gap-3 px-3 py-2.5 transition hover:bg-slate-100"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-ink">
                      {name}
                    </span>
                    <span className="block truncate text-detail text-muted">
                      {me?.job_title || 'No job title'}
                    </span>
                  </span>
                  {me && <RoleBadge role={me.role} />}
                  <ChevronRight
                    size={14}
                    aria-hidden
                    className="shrink-0 text-muted"
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </ProfileSection>
      {user.email && <MyData email={user.email} />}
    </Modal>
  )
}
