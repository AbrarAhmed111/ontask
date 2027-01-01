'use client'

import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { personName } from '@/components/planning/PeopleOnTask'
import { useTaskEditor } from '@/components/planning/useTaskEditor'
import { CompletionModal } from '@/components/tasks/CompletionModal'
import { TaskPlanningProvider } from '@/components/workspaces/TaskPlanningContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useCompletionAlert } from '@/hooks/useCompletionAlert'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useMyWork } from '@/hooks/useMyWork'
import { useSettings } from '@/hooks/useSettings'
import { useWorkspacePeople } from '@/hooks/useWorkspacePeople'
import { assignRule, whatIMay } from '@/lib/access'
import {
  BoardColumn,
  BoardContext,
  moveFor,
  sharedMoveNote,
} from '@/lib/planning/board'
import { MyTask, MyTaskWorkspace, contextOfMyTask } from '@/lib/planning/myWork'
import { myPart, withMyPart } from '@/lib/tasks/participation'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { PERSONAL_WORKSPACE_NAME } from '@/lib/workspaces'
import type { TaskFormValues } from '@/types'
import type { WorkspaceMember, WorkspaceTask } from '@/types/workspace'

const MINUTE = 60_000

// The people already on the task, until the workspace's full list is in.
const asMembers = ({ people, workspace }: MyTask): WorkspaceMember[] =>
  people.map(person => ({
    ...person,
    id: person.userId,
    workspaceId: workspace.id,
    role: 'member',
    joinedAt: '',
  }))

export const contextOf = (
  item: MyTask,
  userId: string | undefined,
): BoardContext => contextOfMyTask(item, userId, personName)

// What Today and My Work share: the person's own tasks from every workspace,
// what the buttons on them do, and the dialogs. Render `dialogs` once, inside
// the Personal Workspace's TaskPlanningProvider.
export function useMyTasks(): {
  userId: string
  home: MyTaskWorkspace | null
  items: MyTask[]
  ready: boolean
  available: boolean
  // Changes once a minute: what is due depends on the time of day.
  minute: number
  // Only while this person's timer runs on it.
  liveSecondsOf: (task: WorkspaceTask) => number | null
  toggleTimer: (task: WorkspaceTask, to: 'start' | 'pause') => void
  finish: (item: MyTask) => void
  move: (item: MyTask, column: BoardColumn) => void
  openAdd: (
    prefill?: Partial<TaskFormValues>,
    onSaved?: (taskId: string) => void,
  ) => void
  openEdit: (item: MyTask) => void
  dialogs: ReactNode
} {
  const { workspace, user } = useWorkspaceDetail()
  const home = useMemo<MyTaskWorkspace | null>(
    () =>
      workspace && {
        id: workspace.id,
        name: PERSONAL_WORKSPACE_NAME,
        slug: workspace.slug,
        type: workspace.type,
        accent: workspace.accent,
        timezone: workspace.timezone,
      },
    [workspace],
  )
  const { settings } = useSettings()
  const completionAlert = useCompletionAlert<WorkspaceTask>(
    settings.soundEnabled,
  )

  // The task in the edit dialog. It keeps its workspace after the task leaves
  // the list (someone else finished it), so the open form does not change.
  const [edited, setEdited] = useState<MyTask | null>(null)
  const isShared = edited?.workspace.type === 'shared'
  const people = useWorkspacePeople(isShared ? edited.workspace.id : null)
  const members = useMemo(
    () => people?.members ?? (edited ? asMembers(edited) : []),
    [people, edited],
  )

  // What this person may do is a matter of that workspace, not of this one.
  // Until its settings are in, they can only put themselves on it.
  const mayAssign = useMemo(() => {
    const me = people?.members.find(member => member.userId === user.id)
    return assignRule(
      user.id,
      people && me ? whatIMay(people.workspace, me, me.role) : () => false,
    )
  }, [people, user.id])

  const work = useMyWork(user, home, members, completionAlert.notify)
  const { error, clearError, items } = work
  useEffect(() => {
    if (!error) return
    showErrorToast(error)
    clearError()
  }, [error, clearError])

  const editor = useTaskEditor({
    tasks: work.tasks,
    actions: work,
    user,
    members,
    isPersonal: !isShared,
    mayAssign,
    goals: [],
  })

  const isPhone = useIsPhone()
  const move = (item: MyTask, column: BoardColumn) => {
    const context = contextOf(item, user.id)
    const result = moveFor(item.task, column, context)
    if (!result) return
    if ('refused' in result) {
      showErrorToast(result.refused, { id: 'my-work-finish' })
      return
    }
    const { action } = result
    const note = sharedMoveNote(item.task, action, context)
    if (action === 'start') work.startTask(item.task.id)
    if (action === 'queue') work.returnToQueue(item.task)
    if (action === 'reopen') work.reopenTask(item.task)
    if (action !== 'finish') {
      if (note) showSuccessToast(note)
      return
    }
    work.finishTask(item.task)
    showSuccessToast(note ?? `${item.task.name} finished.`, {
      // A swipe is done sooner than meant.
      action: isPhone
        ? {
            label: 'Undo',
            run: () =>
              work.reopenTask(
                withMyPart(item.task, user.id, 'completed', Date.now()),
              ),
          }
        : undefined,
    })
  }

  const { getLiveSeconds } = work
  const minute = Math.floor(work.now / MINUTE) * MINUTE
  return {
    userId: user.id,
    home,
    items,
    ready: work.ready,
    available: work.available,
    minute,
    liveSecondsOf: useCallback(
      (task: WorkspaceTask) =>
        (myPart(task, user.id)?.participationStatus ?? task.status) ===
        'working'
          ? Math.floor(getLiveSeconds(task))
          : null,
      [getLiveSeconds, user.id],
    ),
    toggleTimer: (task, to) =>
      to === 'start' ? work.startTask(task.id) : work.pauseTask(task),
    finish: item => move(item, 'done'),
    move,
    openAdd: (prefill, onSaved) => {
      setEdited(null)
      editor.openAdd(prefill, onSaved)
    },
    openEdit: item => {
      setEdited(item)
      editor.openEdit(item.task)
    },
    dialogs: (
      <>
        {/* The form offers the labels of the task's own workspace. */}
        {editor.dialog && isShared ? (
          <TaskPlanningProvider
            workspaceId={edited.workspace.id}
            userId={user.id}
            timeZone={edited.workspace.timezone}
          >
            {editor.dialog}
          </TaskPlanningProvider>
        ) : (
          editor.dialog
        )}
        {completionAlert.task && (
          <CompletionModal
            taskName={completionAlert.task.name}
            onStop={completionAlert.dismiss}
          />
        )}
      </>
    ),
  }
}
