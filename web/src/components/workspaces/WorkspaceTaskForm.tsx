'use client'

import { FormEvent, ReactNode } from 'react'
import { TaskFormValues } from '@/types'
import { Idea, WorkspaceMember } from '@/types/workspace'
import { TemplatePicker } from '@/components/planning/TemplatePicker'
import { TaskForm } from '@/components/tasks/TaskForm'
import { TaskPlanningFields } from '@/components/tasks/TaskPlanningFields'
import { useTaskDevelopment } from '@/components/development/DevelopmentDataContext'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import {
  useCan,
  useOptionalWorkspaceDetail,
} from '@/components/workspaces/WorkspaceDetailContext'
import { MayAssign, assignRule } from '@/lib/access'
import { workspaceToday } from '@/lib/dailyUpdates'
import { taskFormFrom } from '@/lib/planning/templates'

// The workspace flavour of TaskForm: workspace wording, plus the "Assign to"
// picker — except in a personal workspace, where there's nobody else to
// assign to. Whether that's the case is passed in, not looked up. Priority, due
// date, labels and repeat are for both.
export function WorkspaceTaskForm({
  id,
  taskId = '',
  values,
  setValues,
  isPersonal,
  members,
  assignedTo,
  setAssignedTo,
  mayAssign,
  submitLabel,
  onSubmit,
  onCancel,
  ideas,
  showReferenceIdea = true,
  goalField,
}: {
  // See TaskForm.
  id?: string
  // The task being edited; omitted when adding one.
  taskId?: string
  values: TaskFormValues
  setValues: (values: TaskFormValues) => void
  isPersonal: boolean
  members: WorkspaceMember[]
  assignedTo: string[]
  setAssignedTo: (userIds: string[]) => void
  // For a task of another workspace than the open one, where other rules hold.
  mayAssign?: MayAssign
  submitLabel: string
  onSubmit: (event: FormEvent) => void
  onCancel: () => void
  ideas?: Idea[]
  showReferenceIdea?: boolean
  // Choosing the Goal it goes in, where that is not given.
  goalField?: ReactNode
}) {
  const can = useCan()
  const myId = useOptionalWorkspaceDetail()?.user.id
  const planning = useTaskPlanning()
  const labels = planning?.labels
  // A Development Task is one branch and one Pull Request, so it never repeats.
  const isDevelopmentTask = useTaskDevelopment(taskId) !== null
  const planningProps = {
    values,
    onChange: (patch: Partial<TaskFormValues>) =>
      setValues({ ...values, ...patch }),
    canRepeat: !isDevelopmentTask,
    labels: labels?.available ? labels.labels : undefined,
    onCreateLabel: labels?.createLabel,
    today: planning ? workspaceToday(planning.timeZone) : undefined,
  }
  return (
    <TaskForm
      id={id}
      values={values}
      setValues={setValues}
      submitLabel={submitLabel}
      onSubmit={onSubmit}
      onCancel={onCancel}
      targetLabel="Planned time"
      namePlaceholder="e.g. Design the homepage"
      ideas={showReferenceIdea ? ideas : undefined}
      top={
        !taskId &&
        planning && (
          <TemplatePicker
            kind="task"
            onPick={template =>
              setValues(
                taskFormFrom(
                  template,
                  values,
                  workspaceToday(planning.timeZone, new Date()),
                  labels?.available
                    ? new Set(labels.labels.map(label => label.id))
                    : undefined,
                ),
              )
            }
          />
        )
      }
      planning={
        <>
          <TaskPlanningFields {...planningProps} part="main" />
          {goalField}
        </>
      }
      morePlanning={<TaskPlanningFields {...planningProps} part="more" />}
      isMoreOpen={Boolean(taskId)}
      assignment={
        isPersonal
          ? undefined
          : {
              members,
              assignedTo,
              onChange: setAssignedTo,
              mayAssign: mayAssign ?? assignRule(myId, can),
            }
      }
    />
  )
}
