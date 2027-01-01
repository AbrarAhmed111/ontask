'use client'

import { useEffect, useState } from 'react'
import { ScrollText } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { createClient } from '@/lib/supabase/client'
import { timeAgo } from '@/lib/time'
import type { WorkspaceMember } from '@/types/workspace'

const AT_ONCE = 20
type Change = {
  id: number
  actor_id: string | null
  action: string
  subject: string
  detail: string | null
  created_at: string
}

// Who changed people, rights, settings and connections, and who deleted what.
// For the Owner and Admins.
export function ChangeLogCard({
  workspaceId,
  members,
}: {
  workspaceId: string
  members: WorkspaceMember[]
}) {
  const [changes, setChanges] = useState<Change[] | null>(null)
  const [limit, setLimit] = useState(AT_ONCE)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void createClient()
      .from('workspace_changes')
      .select('id, actor_id, action, subject, detail, created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1)
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setFailed(true)
        else setChanges(data as Change[])
      })
    return () => {
      cancelled = true
    }
  }, [workspaceId, limit])

  const nameOf = (id: string | null) => {
    if (!id) return 'OnTask'
    const member = members.find(one => one.userId === id)
    return member?.fullName || member?.email || 'Former member'
  }

  return (
    <SettingsCard icon={ScrollText} title="Change log">
      {failed || !changes?.length ? (
        <p className="px-5 py-4 text-xs text-muted">
          {failed
            ? "Couldn't load the change log."
            : !changes
              ? 'Loading…'
              : 'Changes to people, rights, settings and connections, and deletions, show here from now on.'}
        </p>
      ) : (
        <>
          <ul className="max-h-96 divide-y divide-line/70 overflow-y-auto">
            {changes.slice(0, limit).map(change => (
              <li key={change.id} className="px-5 py-3 text-xs leading-5">
                <span className="font-semibold text-ink">
                  {nameOf(change.actor_id)}
                </span>{' '}
                <span className="text-muted">
                  {change.action} {change.subject}
                  {change.detail && ': '}
                </span>
                <span className="break-words text-ink">{change.detail}</span>
                <span className="ml-2 whitespace-nowrap text-[11px] text-muted">
                  {timeAgo(change.created_at)}
                </span>
              </li>
            ))}
          </ul>
          {changes.length > limit && (
            <div className="border-t border-line/70 p-2 text-center">
              <Button
                variant="ghost"
                onClick={() => setLimit(count => count + AT_ONCE)}
              >
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </SettingsCard>
  )
}
