'use client'

import { EditableLine } from '@/components/ui/EditableLine'
import type { WorkspaceMember } from '@/types/workspace'

export const JOB_TITLE_MAX = 60

// What somebody does here, in their own words. It gives them no rights.
export function JobTitle({
  member,
  isMe,
  onSave,
  className,
}: {
  member: WorkspaceMember
  isMe: boolean
  // Omitted for somebody who may not change it.
  onSave?: (title: string) => Promise<{ success: boolean }>
  className?: string
}) {
  const name = member.fullName || member.email || 'this member'
  return (
    <EditableLine
      value={member.jobTitle ?? ''}
      emptyText={isMe ? 'Add your job title' : 'No job title'}
      fieldLabel={isMe ? 'Your job title' : `Job title of ${name}`}
      buttonLabel={
        isMe ? 'Change your job title' : `Change job title of ${name}`
      }
      placeholder="Software Engineer"
      maxLength={JOB_TITLE_MAX}
      className={className}
      onSave={onSave}
    />
  )
}
