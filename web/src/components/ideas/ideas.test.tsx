import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ideaDate } from '@/components/ideas/IdeaBadges'
import { IdeaCard } from '@/components/ideas/IdeaCard'
import { IdeaDetailsModal } from '@/components/ideas/IdeaDetailsModal'
import { IdeaSelect } from '@/components/ideas/IdeaSelect'
import { IdeaFormModal } from '@/components/ideas/IdeaFormModal'
import type { Idea, WorkspaceMember } from '@/types/workspace'

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({
    title,
    children,
  }: {
    title: string
    children: React.ReactNode
  }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}))

const makeIdea = (overrides: Partial<Idea> = {}): Idea => ({
  id: 'idea-1',
  workspaceId: 'ws-1',
  title: 'Add Calendar Booking to Cold DM System',
  description:
    'Allow prospects to book a slot directly from automated messages',
  type: 'important',
  status: 'open',
  createdBy: 'user-abrar',
  createdAt: '2026-09-20T10:00:00Z',
  updatedAt: '2026-09-20T10:00:00Z',
  archivedAt: null,
  creditedUserIds: ['user-iqra'],
  taskCount: 2,
  goalCount: 1,
  ...overrides,
})

const members: WorkspaceMember[] = [
  {
    id: 'mem-1',
    workspaceId: 'ws-1',
    userId: 'user-abrar',
    role: 'owner',
    joinedAt: '2026-09-01T00:00:00Z',
    fullName: 'Abrar Ahmed',
    email: 'abrar@example.com',
    avatarUrl: null,
  },
  {
    id: 'mem-2',
    workspaceId: 'ws-1',
    userId: 'user-iqra',
    role: 'member',
    joinedAt: '2026-09-02T00:00:00Z',
    fullName: 'Iqra Khan',
    email: 'iqra@example.com',
    avatarUrl: null,
  },
]

const noop = () => {}
const cardOf = (idea: Idea, onDelete?: () => void) => (
  <IdeaCard
    idea={idea}
    members={members}
    onOpen={noop}
    onEdit={noop}
    onArchive={noop}
    onUnarchive={noop}
    onDelete={onDelete}
  />
)

describe('IdeaCard', () => {
  it('shows the title, description, type, status, credit and linked work', () => {
    const html = renderToStaticMarkup(cardOf(makeIdea()))

    expect(html).toContain('Add Calendar Booking to Cold DM System')
    expect(html).toContain('Allow prospects to book a slot')
    expect(html).toContain('Important')
    expect(html).toContain('Open')
    expect(html).toContain('Credit to Iqra Khan')
    expect(html).toContain('2 tasks · 1 goal')
  })

  it('shows when it was added while nothing is linked to it', () => {
    const idea = makeIdea({ taskCount: 0, goalCount: 0 })
    const html = renderToStaticMarkup(cardOf(idea))

    expect(html).toContain(ideaDate(idea.createdAt))
    expect(html).not.toMatch(/\d tasks?/)
  })
})

describe('IdeaDetailsModal', () => {
  const windowOf = (idea: Idea, onDelete?: () => void) =>
    renderToStaticMarkup(
      <IdeaDetailsModal
        idea={idea}
        members={members}
        onEdit={noop}
        onArchive={noop}
        onUnarchive={noop}
        onDelete={onDelete}
        onClose={noop}
      />,
    )

  it('shows who added it and who gets the credit', () => {
    const html = windowOf(makeIdea())
    expect(html).toContain('Abrar Ahmed')
    expect(html).toContain('Iqra Khan')
    expect(html).toContain('2 tasks · 1 goal')
  })

  it('offers Unarchive for an archived idea, and Delete only when allowed', () => {
    expect(windowOf(makeIdea())).toContain('Archive')
    expect(windowOf(makeIdea())).not.toContain('Unarchive')
    expect(windowOf(makeIdea())).not.toContain('Delete')
    const archived = makeIdea({
      status: 'archived',
      archivedAt: '2026-09-21T10:00:00Z',
    })
    expect(windowOf(archived, noop)).toContain('Unarchive')
    expect(windowOf(archived, noop)).toContain('Delete')
  })
})

describe('IdeaSelect', () => {
  const selectOf = (ideas: Idea[], value: string) =>
    renderToStaticMarkup(
      <IdeaSelect ideas={ideas} value={value} onChange={noop} />,
    )

  it('shows the chosen idea, or that there is none', () => {
    const idea = makeIdea()
    expect(selectOf([idea], '')).toContain('No reference idea')
    expect(selectOf([idea], idea.id)).toContain(idea.title)
  })

  it('keeps showing a chosen idea that was archived since', () => {
    const idea = makeIdea({ status: 'archived' })
    expect(selectOf([idea], idea.id)).toContain(idea.title)
  })
})

describe('IdeaFormModal', () => {
  it('renders modal with initial title and member choices', () => {
    const idea = makeIdea()
    const html = renderToStaticMarkup(
      <IdeaFormModal
        initial={idea}
        members={members}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(html).toContain('Edit idea')
    expect(html).toContain('Add Calendar Booking to Cold DM System')
    expect(html).toContain('Iqra Khan')
  })
})
