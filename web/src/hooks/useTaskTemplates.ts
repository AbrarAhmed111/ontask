import { useCallback, useEffect } from 'react'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import type { SnapshotDescriptor } from '@/lib/cache/workspaceSnapshots'
import {
  TaskTemplate,
  TaskTemplateRow,
  rowToTemplate,
} from '@/lib/planning/templates'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

const NO_TEMPLATES: TaskTemplate[] = []
const TEMPLATES: SnapshotDescriptor<TaskTemplate[]> = {
  entity: 'task-templates',
  validate: (value): value is TaskTemplate[] => value === NO_TEMPLATES,
}

const sorted = (templates: TaskTemplate[]) =>
  templates.sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  )

// The workspace's templates, for every member. Who may rename or delete one is
// row-level security.
export function useTaskTemplates(
  workspaceId: string,
  userId: string | undefined,
) {
  const {
    data: templates,
    setData: setTemplates,
    confirm,
    origin,
  } = useWorkspaceSnapshot<TaskTemplate[]>({
    userId,
    workspaceId,
    descriptor: TEMPLATES,
    initial: NO_TEMPLATES,
    persist: false,
  })

  useEffect(() => {
    if (!userId || !workspaceId) return
    let cancelled = false
    const supabase = createClient()
    const fetchTemplates = async () => {
      const { data, error } = await supabase
        .from('task_templates')
        .select('*')
        .eq('workspace_id', workspaceId)
      if (cancelled || error) return
      confirm(sorted(((data ?? []) as TaskTemplateRow[]).map(rowToTemplate)))
    }
    void fetchTemplates()
    const refetch = coalesce(() => void fetchTemplates(), REALTIME_COALESCE_MS)
    const stopResync = onResync(refetch.run)
    const channel = supabase
      .channel(`task-templates-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'task_templates',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        refetch.run,
      )
      // Not tracked: until its migration is applied this table can't be
      // listened to, and that must not look like a lost connection.
      .subscribe()
    return () => {
      cancelled = true
      refetch.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [workspaceId, userId, confirm])

  const put = useCallback(
    (row: TaskTemplateRow) =>
      setTemplates(current =>
        sorted([...current.filter(t => t.id !== row.id), rowToTemplate(row)]),
      ),
    [setTemplates],
  )

  // Null when it was saved, or why it was not.
  const saveTemplate = async (
    name: string,
    source: { taskId: string } | { goalId: string },
  ): Promise<string | null> => {
    const { data, error } = await createClient().rpc('save_as_template', {
      p_name: name.trim(),
      p_task_id: 'taskId' in source ? source.taskId : null,
      p_goal_id: 'goalId' in source ? source.goalId : null,
    })
    if (error || !data)
      return error?.message.includes('200 tasks')
        ? 'A template can hold at most 200 tasks.'
        : "Couldn't save the template. Please try again."
    put(data as TaskTemplateRow)
    return null
  }

  // These two return whether it was done.
  const renameTemplate = async (id: string, name: string) => {
    const { data, error } = await createClient()
      .from('task_templates')
      .update({ name: name.trim() })
      .eq('id', id)
      .select()
      .single()
    if (error || !data) return false
    put(data as TaskTemplateRow)
    return true
  }
  const deleteTemplate = async (id: string) => {
    const { data, error } = await createClient()
      .from('task_templates')
      .delete()
      .eq('id', id)
      .select('id')
    if (error || !data?.length) return false
    setTemplates(current => current.filter(t => t.id !== id))
    return true
  }

  // The new Goal's id, or null when it was not made.
  const createGoalFrom = async (id: string, name: string) => {
    const { data, error } = await createClient().rpc(
      'create_goal_from_template',
      { p_template_id: id, p_name: name.trim() },
    )
    return error ? null : (data as string | null)
  }

  return {
    templates,
    // False until the server has answered, so also while the table is missing.
    available: origin !== 'empty',
    saveTemplate,
    renameTemplate,
    deleteTemplate,
    createGoalFrom,
  }
}
