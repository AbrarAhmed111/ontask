import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { GoalRepositoryControl } from '@/components/goals/GoalRepositoryControl'
import type { Goal, GithubRepository } from '@/types/workspace'

const goal = (repository?: Goal['repository']): Goal => ({
  id: 'g1',
  workspaceId: 'ws-1',
  name: 'Ship login',
  description: null,
  status: 'active',
  createdBy: 'u-1',
  targetDate: null,
  position: 1,
  createdAt: '2026-11-29T00:00:00Z',
  updatedAt: '2026-11-29T00:00:00Z',
  completedAt: null,
  archivedAt: null,
  repository,
})

const repos: GithubRepository[] = [
  { id: 10, fullName: 'acme/web', url: null, status: 'connected' },
]

const render = (g: Goal, list: GithubRepository[] = repos) =>
  renderToStaticMarkup(
    <GoalRepositoryControl
      goal={g}
      repositories={list}
      connectUrl="/api/integrations/github/install?workspace_id=ws-1"
    />,
  )

describe('GoalRepositoryControl', () => {
  it('renders nothing until the goal’s repository is known', () => {
    expect(render(goal())).toBe('')
  })

  it('shows the attached repository and says its tasks are tracked there', () => {
    const html = render(
      goal({
        repositoryId: 10,
        installationId: 7,
        fullName: 'acme/web',
        url: null,
      }),
    )
    expect(html).toContain('acme/web')
    expect(html).toContain('Development Tasks in this goal are tracked here.')
    expect(html).toContain('Change')
  })

  it('offers to connect a repository when the goal has none', () => {
    const html = render(goal(null))
    expect(html).toContain('Connect the repository this goal')
    expect(html).toContain('aria-label="Repository"')
  })

  it('links to GitHub when nothing is tracked yet', () => {
    const html = render(goal(null), [])
    expect(html).toContain('Connect GitHub to choose a repository')
    expect(html).toContain('/api/integrations/github/install')
  })
})
