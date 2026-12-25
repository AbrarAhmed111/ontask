import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WorkspaceTaskCard } from '@/components/workspaces/WorkspaceTaskCard'
import type {
  WorkspaceMember,
  WorkspaceTask,
  WorkspaceTaskStatus,
} from '@/types/workspace'

const noop = () => {}
const part = (userId: string, participationStatus: WorkspaceTaskStatus) => ({
  id: `${userId}-part`,
  taskId: 't',
  userId,
  participationStatus,
  startedAt: participationStatus === 'working' ? '2026-12-25T09:00:00Z' : null,
  accumulatedSeconds: 0,
  completedAt: null,
  removedAt: null,
})

// The timer button "me" gets on a task I share with Sara.
function timerButton(mine: WorkspaceTaskStatus, hers: WorkspaceTaskStatus) {
  const status = [mine, hers].includes('working') ? 'working' : mine
  const html = renderToStaticMarkup(
    <WorkspaceTaskCard
      task={
        {
          id: 't',
          workspaceId: 'ws-1',
          parentTaskId: null,
          goalId: null,
          createdBy: 'me',
          assignedTo: 'me',
          name: 'Write the copy',
          description: null,
          plannedMinutes: 60,
          workedSeconds: 0,
          status,
          startedAt: null,
          completedAt: null,
          collaborators: [part('me', mine), part('sara', hers)],
        } as unknown as WorkspaceTask
      }
      workedSeconds={0}
      members={[] as WorkspaceMember[]}
      user={{ id: 'me', email: '', fullName: 'Me', avatarUrl: null }}
      onStart={noop}
      onPause={noop}
      onEmergencyStop={noop}
      onFinish={noop}
      onReopen={noop}
      onEdit={noop}
      onDelete={noop}
      onReassign={noop}
    />,
  )
  return /<\/svg> ?(Pause|Start|Resume)</.exec(html)?.[1]
}

describe('the timer button on a shared task', () => {
  it('follows my own part, whatever someone else is doing', () => {
    expect(timerButton('queued', 'working')).toBe('Start')
    expect(timerButton('paused', 'working')).toBe('Resume')
    expect(timerButton('working', 'queued')).toBe('Pause')
    expect(timerButton('working', 'completed')).toBe('Pause')
  })
})
