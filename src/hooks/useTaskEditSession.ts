'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AuthUser } from '@/hooks/useAuth'
import { useTaskPresence } from '@/hooks/useTaskPresence'
import { changedSince, editableSnapshot } from '@/lib/realtime/remoteChange'
import type { TaskFormValues } from '@/types'
import type { WorkspaceTask } from '@/types/workspace'

// The live side of an open "edit task" form: who else has the task open
// (presence), whether this form has unsaved edits (shared as "editing"), and
// whether someone else changed the task since the form was opened.
export function useTaskEditSession({
  open,
  taskId,
  tasks,
  form,
  assignees,
  user,
}: {
  open: boolean
  taskId: string | null
  tasks: WorkspaceTask[]
  form: TaskFormValues
  assignees: string[]
  user: AuthUser | null
}) {
  const [baseline, setBaseline] = useState<{
    form: string
    remote: string
  } | null>(null)

  const task =
    open && taskId ? (tasks.find(t => t.id === taskId) ?? null) : null
  const remoteChanged =
    task !== null && baseline !== null && changedSince(baseline.remote, task)
  const dirty =
    open &&
    baseline !== null &&
    JSON.stringify({ taskForm: form, taskAssignees: assignees }) !==
      baseline.form

  const presence = useTaskPresence(
    open ? taskId : null,
    user,
    user?.fullName || user?.email || 'Someone',
  )
  const { setEditing } = presence
  useEffect(() => {
    setEditing(dirty)
  }, [dirty, setEditing])

  // Call when the form is filled from the task (opening it, or reloading
  // their version).
  const begin = useCallback(
    (current: WorkspaceTask, values: TaskFormValues, selected: string[]) => {
      setBaseline({
        form: JSON.stringify({ taskForm: values, taskAssignees: selected }),
        remote: editableSnapshot(current),
      })
    },
    [],
  )

  // "Keep mine": stop warning about the change; saving still overwrites it.
  const keepMine = useCallback(() => {
    if (!task) return
    const snapshot = editableSnapshot(task)
    setBaseline(current =>
      current ? { ...current, remote: snapshot } : current,
    )
  }, [task])

  return { task, remoteChanged, presence, begin, keepMine }
}
