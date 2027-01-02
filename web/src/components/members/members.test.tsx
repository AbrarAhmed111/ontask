import { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactTestInstance, create } from 'react-test-renderer'
import { AccessModal } from '@/components/members/AccessModal'
import { InviteMemberModal } from '@/components/workspaces/InviteMemberModal'
import { WorkspaceMembersSection } from '@/components/workspaces/WorkspaceMembersSection'
import { act, settle } from '@/test/renderHook'
import type {
  Workspace,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspacePermission,
  WorkspaceRole,
} from '@/types/workspace'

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

const noop = () => {}

const person = (
  userId: string,
  role: WorkspaceRole,
  overrides: Partial<WorkspaceMember> = {},
): WorkspaceMember => ({
  id: `m-${userId}`,
  workspaceId: 'w1',
  userId,
  role,
  joinedAt: '2026-01-01',
  fullName: userId,
  email: `${userId}@example.com`,
  avatarUrl: null,
  ...overrides,
})
const olive = person('Olive', 'owner', { jobTitle: 'Product Lead' })
const iqra = person('Iqra', 'admin')
const ada = person('Ada', 'admin')
const sam = person('Sam', 'member', {
  exceptions: { invite_members: true, assign_others: false },
})
const everyone = [olive, iqra, ada, sam]

const workspace = {
  id: 'w1',
  memberPermissions: ['manage_goals', 'assign_others', 'edit_others_tasks'],
  eventsMembersCanCreate: false,
} as unknown as Workspace

const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('')

const mount = (element: ReactElement) => {
  let renderer!: ReturnType<typeof create>
  act(() => {
    renderer = create(element, { createNodeMock: () => null })
  })
  const root = renderer.root
  const buttons = () => root.findAllByType('button')
  const named = (name: string) =>
    buttons().find(
      b => b.props['aria-label'] === name || text(b).trim() === name,
    )
  return {
    root,
    page: () => text(root),
    labels: () => buttons().map(b => b.props['aria-label'] ?? text(b).trim()),
    has: (name: string) => Boolean(named(name)),
    press: async (name: string) => {
      const button = named(name)
      if (!button) throw new Error(`No button "${name}"`)
      act(() => void button.props.onClick?.())
      await settle()
    },
    submit: async () => {
      act(
        () =>
          void root
            .findByType('form')
            .props.onSubmit({ preventDefault: () => {} }),
      )
      await settle()
    },
  }
}

const invitation = (
  overrides: Partial<WorkspaceInvitation>,
): WorkspaceInvitation => ({
  id: 'i1',
  workspaceId: 'w1',
  workspaceName: null,
  invitedBy: 'Olive',
  inviterName: null,
  invitedEmail: 'new@example.com',
  invitedUserId: null,
  role: 'member',
  message: null,
  status: 'pending',
  rejectionReason: null,
  createdAt: '2026-01-01',
  respondedAt: null,
  expiresAt: '2026-02-01',
  ...overrides,
})

describe('the Members page', () => {
  const page = (
    viewer: WorkspaceMember,
    props: Partial<Parameters<typeof WorkspaceMembersSection>[0]> = {},
  ) =>
    mount(
      <WorkspaceMembersSection
        ready
        members={everyone}
        onMessage={() => {}}
        currentUserId={viewer.userId}
        onlineUserIds={new Set()}
        workSessionsByUserId={new Map()}
        activeTasksByUserId={new Map()}
        role={viewer.role}
        canInvite={viewer.role !== 'member'}
        onSaveJobTitle={async () => ({ success: true })}
        onEditAccess={noop}
        onRemoveMember={noop}
        onEditAvailability={noop}
        invitationsReady
        invitations={[]}
        onInvite={noop}
        onCancelInvitation={noop}
        onDeleteInvitation={noop}
        onLeave={noop}
        {...props}
      />,
    )
  // What is not on a member's line opens below it.
  const openAll = async (view: ReturnType<typeof page>) => {
    for (const { userId } of everyone) await view.press(`Details of ${userId}`)
    return view
  }
  const managed = (view: ReturnType<typeof page>) =>
    everyone.map(m => m.userId).filter(id => view.has(`Manage ${id}`))
  const correctable = (view: ReturnType<typeof page>) =>
    everyone
      .map(m => m.userId)
      .filter(id => view.has(`Edit availability for ${id}`))

  it.each([
    [olive, ['Iqra', 'Ada', 'Sam'], ['Olive', 'Iqra', 'Ada', 'Sam']],
    [iqra, ['Sam'], ['Iqra', 'Sam']],
    [sam, [], ['Sam']],
  ] as const)(
    'gives $userId the people they may change',
    async (viewer, manages, corrects) => {
      const view = page(viewer)
      expect(correctable(view)).toEqual([])
      await openAll(view)
      expect(managed(view)).toEqual(manages)
      expect(correctable(view)).toEqual(corrects)
    },
  )

  it('lets everyone leave but the Owner', () => {
    expect(page(olive).has('Leave')).toBe(false)
    expect(page(iqra).has('Leave')).toBe(true)
    expect(page(sam).has('Leave')).toBe(true)
    // Not known yet whether this is the Owner.
    expect(page(sam, { role: null }).has('Leave')).toBe(false)
  })

  it('shows exceptions to those above and to the person', async () => {
    for (const viewer of [olive, iqra, sam])
      expect((await openAll(page(viewer))).page()).toContain('2 exceptions')
    const other = person('Zoe', 'member')
    expect((await openAll(page(other))).page()).not.toContain('exception')
  })

  it('opens Access and Remove from the menu', async () => {
    const onEditAccess = vi.fn()
    const onRemoveMember = vi.fn()
    const view = page(olive, { onEditAccess, onRemoveMember })
    await view.press('Manage Sam')
    await view.press('Access')
    expect(onEditAccess).toHaveBeenCalledWith(sam)
    await view.press('Manage Iqra')
    await view.press('Remove')
    expect(onRemoveMember).toHaveBeenCalledWith(iqra)
    // Choosing closes it.
    expect(view.has('Remove')).toBe(false)
  })

  it('still removes people while the database has no roles', async () => {
    const view = page(olive, {
      onEditAccess: undefined,
      onSaveJobTitle: undefined,
    })
    expect(view.page()).not.toContain('job title')
    await view.press('Manage Sam')
    expect(view.has('Access')).toBe(false)
    expect(view.has('Remove')).toBe(true)
  })

  it('saves a job title, and keeps what was typed when that fails', async () => {
    const onSaveJobTitle = vi.fn(async () => ({ success: false }))
    const view = page(sam, { onSaveJobTitle })
    expect(view.page()).toContain('Product Lead')
    await view.press('Details of Sam')
    expect(view.page()).toContain('Add your job title')
    await view.press('Change your job title')
    const input = () => view.root.findByType('input')
    expect(input().props.maxLength).toBe(60)
    act(() => input().props.onChange({ target: { value: 'Designer' } }))
    await view.submit()
    expect(onSaveJobTitle).toHaveBeenCalledWith(sam, 'Designer')
    expect(input().props.value).toBe('Designer')

    onSaveJobTitle.mockResolvedValue({ success: true })
    await view.submit()
    expect(view.root.findAllByType('input')).toHaveLength(0)
  })

  describe('invitations', () => {
    const invitations = [
      invitation({ id: 'a', invitedEmail: 'member@x.co' }),
      invitation({ id: 'b', invitedEmail: 'admin@x.co', role: 'admin' }),
      invitation({
        id: 'c',
        invitedEmail: 'no@x.co',
        status: 'rejected',
        rejectionReason: 'Too busy',
      }),
    ]
    it('to an Admin are the Owner’s to cancel', () => {
      const owner = page(olive, { invitations })
      expect(owner.has('Cancel invitation to member@x.co')).toBe(true)
      expect(owner.has('Cancel invitation to admin@x.co')).toBe(true)
      const admin = page(iqra, { invitations })
      expect(admin.has('Cancel invitation to member@x.co')).toBe(true)
      expect(admin.has('Cancel invitation to admin@x.co')).toBe(false)
      expect(admin.page()).toContain('Too busy')
    })
    it('are open to a Member who may invite, and only listed for others', () => {
      const allowed = page(sam, { invitations, canInvite: true })
      expect(allowed.has('Invite')).toBe(true)
      expect(allowed.has('Cancel invitation to member@x.co')).toBe(true)
      expect(allowed.has('Cancel invitation to admin@x.co')).toBe(false)
      const plain = page(sam, { invitations })
      expect(plain.has('Invite')).toBe(false)
      expect(plain.page()).toContain('member@x.co')
      expect(plain.page()).not.toContain('no@x.co')
      expect(plain.has('Cancel invitation to member@x.co')).toBe(false)
    })
  })
})

describe('Access for one person', () => {
  const onSave = vi.fn(async () => ({ success: true }))
  const onClose = vi.fn()
  beforeEach(() => {
    onSave.mockClear()
    onClose.mockClear()
  })
  const open = (member = sam, canChangeRole = true) => {
    const view = mount(
      <AccessModal
        member={member}
        workspace={workspace}
        canChangeRole={canChangeRole}
        onSave={onSave}
        onClose={onClose}
      />,
    )
    const box = (label: string) =>
      view.root.findAll(
        n => n.type === 'input' && n.props['aria-label'] === label,
      )[0]
    return {
      ...view,
      on: (label: string) => box(label).props.checked as boolean,
      set: (label: string, checked: boolean) =>
        act(() => box(label).props.onChange({ target: { checked } })),
      switches: () => view.root.findAllByType('input').length,
    }
  }
  const saved = (exceptions: Partial<Record<WorkspacePermission, boolean>>) =>
    expect(onSave).toHaveBeenCalledWith('Sam', { role: undefined, exceptions })

  it('starts from the team settings and what was changed for them', () => {
    const view = open()
    expect(view.on('Invite people')).toBe(true)
    expect(view.on('Create and edit Projects and Goals')).toBe(true)
    expect(view.on('Assign work to other people')).toBe(false)
    expect(view.on('Delete other people’s work')).toBe(false)
    expect(view.page().match(/Changed for Sam/g)).toHaveLength(2)
  })

  it('saves only what differs from the team, and only on Save', async () => {
    const view = open()
    view.set('Assign work to other people', true)
    view.set('Create and edit Projects and Goals', false)
    expect(onSave).not.toHaveBeenCalled()
    await view.submit()
    saved({ invite_members: true, manage_goals: false })
    expect(onClose).toHaveBeenCalled()
  })

  it('resets to the team settings', async () => {
    const view = open()
    await view.press('Reset to team settings')
    expect(view.on('Invite people')).toBe(false)
    expect(view.has('Reset to team settings')).toBe(false)
    await view.submit()
    saved({})
  })

  it('makes them an Admin, who has no exceptions', async () => {
    const view = open()
    await view.press('Admin')
    expect(view.switches()).toBe(0)
    await view.submit()
    expect(onSave).toHaveBeenCalledWith('Sam', {
      role: 'admin',
      exceptions: {},
    })
  })

  it('makes an Admin a Member again', async () => {
    const view = open(iqra)
    expect(view.switches()).toBe(0)
    await view.press('Member')
    await view.submit()
    expect(onSave).toHaveBeenCalledWith('Iqra', {
      role: 'member',
      exceptions: {},
    })
  })

  it('has no role choice for an Admin', () => {
    expect(open(sam, false).has('Admin')).toBe(false)
  })

  it('stays open and says why when it could not be saved', async () => {
    onSave.mockResolvedValueOnce({
      success: false,
      error: 'You no longer have permission to do this.',
    } as never)
    const view = open()
    await view.submit()
    expect(view.page()).toContain('You no longer have permission to do this.')
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('inviting', () => {
  const open = (canInviteAdmins: boolean) => {
    const onInvite = vi.fn(async () => ({ success: true, emailSent: true }))
    const view = mount(
      <InviteMemberModal
        canInviteAdmins={canInviteAdmins}
        onInvite={onInvite}
        onClose={noop}
      />,
    )
    act(() =>
      view.root
        .findByType('input')
        .props.onChange({ target: { value: 'new@x.co' } }),
    )
    return { ...view, onInvite }
  }

  it('is as a Member unless the Owner chooses otherwise', async () => {
    const owner = open(true)
    await owner.submit()
    expect(owner.onInvite).toHaveBeenLastCalledWith('new@x.co', '', 'member')
    await owner.press('Admin')
    await owner.submit()
    expect(owner.onInvite).toHaveBeenLastCalledWith('new@x.co', '', 'admin')
    expect(open(false).has('Admin')).toBe(false)
  })
})
