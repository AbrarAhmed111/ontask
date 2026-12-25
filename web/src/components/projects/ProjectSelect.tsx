'use client'

import { useEffect, useState } from 'react'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { useOptionalWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { isOver } from '@/lib/projects/projects'
import { createClient } from '@/lib/supabase/client'
import type { ProjectStatus } from '@/types/workspace'

type Option = { id: string; name: string; status: ProjectStatus }

// Which project a Goal belongs to. Not there when the workspace has none.
export function ProjectSelect({
  value,
  onChange,
}: {
  value: string
  onChange: (projectId: string) => void
}) {
  const detail = useOptionalWorkspaceDetail()
  const workspaceId =
    detail && !detail.isPersonal ? detail.workspaceId : undefined
  const [projects, setProjects] = useState<Option[]>([])

  useEffect(() => {
    if (!workspaceId) return
    let cancelled = false
    void createClient()
      .from('projects')
      .select('id, name, status')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true })
      .then(({ data }) => {
        if (!cancelled) setProjects((data ?? []) as Option[])
      })
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  const options = projects.filter(
    project => project.id === value || !isOver(project),
  )
  if (options.length === 0) return null
  return (
    <div>
      <p className="mb-2 text-xs font-semibold text-muted">
        Project <span className="font-normal text-muted/80">(optional)</span>
      </p>
      <SelectMenu
        label="Project"
        value={value}
        options={[
          { value: '', label: 'No project' },
          ...options.map(project => ({
            value: project.id,
            label: project.name,
          })),
        ]}
        onChange={onChange}
      />
    </div>
  )
}
