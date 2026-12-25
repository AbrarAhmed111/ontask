'use client'

import { FormEvent, useRef, useState } from 'react'
import { GoalForm } from '@/components/goals/GoalForm'
import { TemplatePicker } from '@/components/planning/TemplatePicker'
import { Modal } from '@/components/ui/Modal'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import type {
  GoalFormValues,
  useWorkspaceGoals,
} from '@/hooks/useWorkspaceGoals'
import { workspaceToday } from '@/lib/dailyUpdates'
import {
  TaskTemplate,
  goalChanges,
  goalFormFrom,
  taskCountText,
} from '@/lib/planning/templates'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import type { Idea } from '@/types/workspace'

const EMPTY_FORM: GoalFormValues = {
  name: '',
  description: '',
  targetDate: '',
  ideaId: '',
}

// Creates a Goal, empty or with the tasks of a template.
export function NewGoalModal({
  createGoal,
  updateGoal,
  ideas,
  projectId = '',
  onClose,
}: Pick<ReturnType<typeof useWorkspaceGoals>, 'createGoal' | 'updateGoal'> & {
  ideas?: Idea[]
  // The project it is made from, to start with.
  projectId?: string
  onClose: () => void
}) {
  const planning = useTaskPlanning()
  const today = workspaceToday(planning?.timeZone ?? 'UTC', new Date())
  const [form, setForm] = useState<GoalFormValues>({
    ...EMPTY_FORM,
    projectId,
  })
  const [template, setTemplate] = useState<Extract<
    TaskTemplate,
    { kind: 'goal' }
  > | null>(null)
  const creating = useRef(false)

  const create = async (event: FormEvent) => {
    if (!template || !planning) {
      if (!createGoal(event, form)) return
    } else {
      event.preventDefault()
      if (creating.current || !form.name.trim()) return
      creating.current = true
      const id = await planning.templates.createGoalFrom(template.id, form.name)
      creating.current = false
      if (!id) {
        showErrorToast("Couldn't create the goal. Please try again.")
        return
      }
      updateGoal(id, goalChanges(template, form, today))
    }
    onClose()
    showSuccessToast('Goal created.')
  }

  return (
    <Modal eyebrow="New goal" title="Create a goal" onClose={onClose}>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
        <TemplatePicker
          kind="goal"
          onPick={picked => {
            setTemplate(picked)
            setForm(goalFormFrom(picked, form, today))
          }}
        />
        {template && (
          <p className="text-xs text-muted">
            {template.name}, {taskCountText(template.taskCount).toLowerCase()}{' '}
            <button
              type="button"
              onClick={() => setTemplate(null)}
              className="font-semibold text-[var(--ws-accent,#375b4b)] hover:underline"
            >
              Don&rsquo;t use
            </button>
          </p>
        )}
      </div>
      <GoalForm
        values={form}
        setValues={setForm}
        submitLabel="Create goal"
        onSubmit={event => void create(event)}
        onCancel={onClose}
        ideas={ideas}
      />
    </Modal>
  )
}
