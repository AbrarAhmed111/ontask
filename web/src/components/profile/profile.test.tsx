import { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactTestInstance, create } from 'react-test-renderer'
import { WorkspaceActivityFeed } from '@/components/workspaces/WorkspaceActivityFeed'
import {
  PersonButton,
  ProfileProvider,
} from '@/components/profile/ProfileContext'
import {
  WorkspaceDetailContext,
  WorkspaceDetailContextValue,
} from '@/components/workspaces/WorkspaceDetailContext'
import type { MemberTask } from '@/hooks/useMemberTasks'
import { act, settle } from '@/test/renderHook'
import type { WorkspaceMember, WorkspaceRole } from '@/types/workspace'

const push = vi.fn()
let tasks: MemberTask[] | null = []
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/hooks/useNow', () => ({
  useNow: () => Date.parse('2026-03-04T12:00:00Z'),
}))
vi.mock('@/hooks/useMemberTasks', () => ({
  useMemberTasks: () => ({ tasks, failed: tasks === null }),
}))
// The real one renders through a portal, which has nowhere to go here.
vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
}))
vi.mock('@/lib/toast', () => ({
  showErrorToast: vi.fn(),
  showSuccessToast: vi.fn(),
}))

const person = (
  userId: string,
  role: WorkspaceRole,
  overrides: Partial<WorkspaceMember> = {},
): WorkspaceMember => ({
  id: `m-${userId}`,
  workspaceId: 'w1',
  userId,
  role,
  joinedAt: '2026-03-04T12:00:00Z',
  fullName: userId,
  email: `${userId.toLowerCase()}@example.com`,
  avatarUrl: null,
  ...overrides,
})
const sam = person('Sam', 'member')
const ada = person('Ada', 'admin', {
  jobTitle: 'Designer',
  workingTimezone: 'Asia/Dhaka',
  workingHoursStart: '09:00:00',
  workingHoursEnd: '17:00:00',
  workingDays: [1, 2],
})
const olive = person('Olive', 'owner')

const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('')

const updateMyName = vi.fn(async () => ({ success: true as const }))

function mount(
  children: ReactElement,
  { me = 'Sam', members = [sam, ada, olive] } = {},
) {
  const role = members.find(m => m.userId === me)?.role ?? null
  const value = {
    user: { id: me, email: null, fullName: me, avatarUrl: null },
    role,
    workspace: {
      id: 'w1',
      slug: 'acme',
      timezone: 'UTC',
      memberPermissions: [],
    },
    onlineUserIds: new Set<string>(),
    workSessionsByUserId: new Map(),
    activeTasksByUserId: new Map(),
    updateMyName,
    updateMyPhoto: vi.fn(),
    updateJobTitle: vi.fn(),
    updateMemberAvailability: vi.fn(),
  } as unknown as WorkspaceDetailContextValue
  const tree = (list: WorkspaceMember[]) => (
    <WorkspaceDetailContext.Provider value={value}>
      <ProfileProvider members={list}>{children}</ProfileProvider>
    </WorkspaceDetailContext.Provider>
  )
  let renderer!: ReturnType<typeof create>
  act(() => {
    renderer = create(tree(members), { createNodeMock: () => null })
  })
  const { root } = renderer
  const named = (name: string) =>
    root
      .findAllByType('button')
      .find(b => b.props['aria-label'] === name || text(b).trim() === name)
  return {
    root,
    has: (name: string) => Boolean(named(name)),
    panel: () => root.findAllByType('section')[0],
    page: () => text(root),
    withMembers: (list: WorkspaceMember[]) =>
      act(() => renderer.update(tree(list))),
    press: async (name: string) => {
      const button = named(name)
      if (!button) throw new Error(`No button "${name}"`)
      const stopPropagation = vi.fn()
      act(() => void button.props.onClick({ stopPropagation }))
      await settle()
      return stopPropagation
    },
  }
}

const face = (userId: string) => (
  <PersonButton userId={userId} name={userId}>
    {userId}
  </PersonButton>
)

beforeEach(() => {
  tasks = []
  push.mockClear()
  updateMyName.mockClear()
})

describe('a person', () => {
  it('opens their profile, and not what is behind them', async () => {
    const page = mount(face('Ada'))
    const stopPropagation = await page.press('Profile of Ada')
    expect(stopPropagation).toHaveBeenCalled()
    const said = text(page.panel())
    for (const part of [
      'Ada',
      'Designer',
      'Admin',
      'ada@example.com',
      '9:00 AM - 5:00 PM',
      'Mon, Tue',
      'Asia/Dhaka',
      'March 4, 2026',
    ])
      expect(said).toContain(part)
  })

  it('is plain text when they are no member, or there is no workspace', () => {
    expect(mount(face('Gone')).has('Profile of Gone')).toBe(false)
    let renderer!: ReturnType<typeof create>
    act(() => {
      renderer = create(face('Ada'))
    })
    expect(renderer.root.findAllByType('button')).toHaveLength(0)
  })

  it('goes away with somebody who is removed', async () => {
    const page = mount(face('Ada'))
    await page.press('Profile of Ada')
    page.withMembers([sam, olive])
    expect(page.panel()).toBeUndefined()
  })
})

describe('what can be changed', () => {
  it("is nothing on a teammate's profile, for a member", async () => {
    const page = mount(face('Ada'))
    await page.press('Profile of Ada')
    expect(page.has('Change your name')).toBe(false)
    expect(page.has('Change job title of Ada')).toBe(false)
    expect(page.has('Change the hours of Ada')).toBe(false)
    expect(page.has('Message')).toBe(true)
  })

  it("is the title and hours for an Owner, never somebody's name", async () => {
    const page = mount(face('Ada'), { me: 'Olive' })
    await page.press('Profile of Ada')
    expect(page.has('Change job title of Ada')).toBe(true)
    expect(page.has('Change the hours of Ada')).toBe(true)
    expect(page.has('Change your name')).toBe(false)
  })

  it('is my own name, title and hours, without writing to myself', async () => {
    const page = mount(face('Sam'))
    await page.press('Profile of Sam')
    expect(page.has('Change your job title')).toBe(true)
    expect(page.has('Change your hours')).toBe(true)
    expect(page.has('Message')).toBe(false)
    await page.press('Change your name')
    const field = page.root.find(
      node => node.type === 'input' && node.props.type !== 'file',
    )
    act(() => field.props.onChange({ target: { value: '  ' } }))
    const submit = () =>
      act(
        () =>
          void page.root
            .findByType('form')
            .props.onSubmit({ preventDefault: () => {} }),
      )
    submit()
    expect(updateMyName).not.toHaveBeenCalled()
    act(() => field.props.onChange({ target: { value: 'Samir' } }))
    submit()
    await settle()
    expect(updateMyName).toHaveBeenCalledWith('Samir')
  })
})

it('writes to them in the Inbox', async () => {
  const page = mount(face('Ada'))
  await page.press('Profile of Ada')
  await page.press('Message')
  expect(push).toHaveBeenCalledWith('/workspaces/acme/messages?with=Ada')
  expect(page.panel()).toBeUndefined()
})

it('says when there is nothing open, and when that is not known', async () => {
  const page = mount(face('Ada'))
  await page.press('Profile of Ada')
  expect(page.page()).toContain('Nothing open in this workspace.')
  tasks = null
  const other = mount(face('Ada'))
  await other.press('Profile of Ada')
  expect(other.page()).toContain("Couldn't load the tasks.")
})

it('makes who did it clickable in the activity', () => {
  const event = (id: string, eventType: string) => ({
    id,
    actorId: 'Ada',
    eventType,
    metadata: { title: 'Logo', blocking_title: 'Brief' },
    createdAt: '2026-03-04T12:00:00Z',
  })
  const page = mount(
    <WorkspaceActivityFeed
      events={[event('1', 'created'), event('2', 'task_blocked')] as never[]}
      members={[ada]}
    />,
  )
  expect(page.root.findAllByType('button')).toHaveLength(1)
  expect(page.page()).toContain('Ada created "Logo"')
  expect(page.page()).toContain('"Logo" is now blocked by "Brief"')
})
