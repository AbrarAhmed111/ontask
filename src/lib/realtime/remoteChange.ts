import type { WorkspaceTask } from '@/types/workspace'

// The parts of a task an edit form reads and writes. If one of these changes
// under someone with the form open, saving the form would silently overwrite
// that change.
export function editableSnapshot(task: WorkspaceTask): string {
  return JSON.stringify({
    name: task.name,
    description: task.description ?? null,
    plannedMinutes: task.plannedMinutes ?? null,
    progressLabel: task.progressLabel ?? null,
    progressPercentage: task.progressPercentage ?? null,
    ideaId: task.ideaId ?? null,
    assignedTo: task.assignedTo ?? null,
    assignees: (task.collaborators ?? [])
      .filter(collaborator => collaborator.removedAt === null)
      .map(collaborator => collaborator.userId)
      .sort(),
  })
}

export function changedSince(baseline: string, task: WorkspaceTask): boolean {
  return editableSnapshot(task) !== baseline
}
