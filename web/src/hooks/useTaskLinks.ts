import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { accessErrorMessage } from '@/lib/access'
import { createClient } from '@/lib/supabase/client'
import { blockingTasksFor } from '@/lib/goals/dependencies'
import { NO_LINKS, taskLinksOf, watchTaskLinks } from '@/lib/tasks/taskLinks'

// What the tasks of a workspace wait for (lib/tasks/taskLinks).
export function useTaskLinks(
  workspaceId: string,
  userId: string | undefined,
  onError?: (message: string) => void,
) {
  const active = !!workspaceId && !!userId
  const subscribe = useCallback(
    (listener: () => void) =>
      active
        ? watchTaskLinks(createClient(), workspaceId, listener)
        : () => undefined,
    [active, workspaceId],
  )
  const { links, tasks, ready } = useSyncExternalStore(
    subscribe,
    () => (active ? taskLinksOf(workspaceId) : NO_LINKS),
    () => NO_LINKS,
  )

  const actions = useMemo(
    () => ({
      addLink: async (blockingTaskId: string, blockedTaskId: string) => {
        const { error } = await createClient().rpc('add_task_dependency', {
          p_blocking_task_id: blockingTaskId,
          p_blocked_task_id: blockedTaskId,
        })
        if (error)
          onError?.(
            /circular/.test(error.message ?? '')
              ? 'These tasks would wait for each other, so neither could ever start.'
              : accessErrorMessage(error, "Couldn't add the dependency."),
          )
      },
      removeLink: async (linkId: string) => {
        const { error } = await createClient().rpc('remove_task_dependency', {
          p_dependency_id: linkId,
        })
        if (error)
          onError?.(
            accessErrorMessage(error, "Couldn't remove the dependency."),
          )
      },
    }),
    [onError],
  )

  return {
    links,
    linkedTasks: tasks,
    linksReady: ready,
    waitingFor: useCallback(
      (taskId: string) => blockingTasksFor(taskId, links, tasks),
      [links, tasks],
    ),
    ...actions,
  }
}
