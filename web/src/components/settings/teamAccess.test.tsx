import { describe, expect, it, vi } from 'vitest'
import { create } from 'react-test-renderer'
import { TeamPermissionsCard } from '@/components/settings/TeamPermissionsCard'
import { TransferOwnershipCard } from '@/components/settings/TransferOwnershipCard'
import { act, settle } from '@/test/renderHook'
import type { Workspace, WorkspaceMember } from '@/types/workspace'

vi.mock('@/lib/toast', () => ({
  showErrorToast: vi.fn(),
  showSuccessToast: vi.fn(),
}))

const workspace = {
  id: 'w1',
  name: 'Design Team',
  memberPermissions: ['manage_goals', 'assign_others'],
  eventsMembersCanCreate: true,
} as unknown as Workspace

const person = (
  userId: string,
  role: WorkspaceMember['role'],
): WorkspaceMember => ({
  id: `m-${userId}`,
  workspaceId: 'w1',
  userId,
  role,
  joinedAt: '2026-01-01',
  fullName: userId,
  email: null,
  avatarUrl: null,
})

const mount = (element: React.ReactElement) => {
  let renderer!: ReturnType<typeof create>
  act(() => {
    renderer = create(element, { createNodeMock: () => null })
  })
  return {
    root: renderer.root,
    page: () => JSON.stringify(renderer.toJSON()),
    update: (next: React.ReactElement) => act(() => renderer.update(next)),
  }
}

describe('What Members can do', () => {
  const card = (props: Partial<Parameters<typeof TeamPermissionsCard>[0]>) => (
    <TeamPermissionsCard
      workspace={workspace}
      canManage
      onSave={async () => ({ success: true })}
      {...props}
    />
  )
  const box = (view: ReturnType<typeof mount>, label: string) =>
    view.root.find(n => n.type === 'input' && n.props['aria-label'] === label)

  it('saves the whole list with the one switch changed, events included', async () => {
    const onSave = vi.fn(async () => ({ success: true }))
    const view = mount(card({ onSave }))
    expect(box(view, 'Create team events').props.checked).toBe(true)
    expect(box(view, 'Invite people').props.checked).toBe(false)
    act(() =>
      box(view, 'Invite people').props.onChange({ target: { checked: true } }),
    )
    // One at a time: the next would start from a list without this one.
    expect(box(view, 'Create team events').props.disabled).toBe(true)
    await settle()
    expect(onSave).toHaveBeenLastCalledWith([
      'invite_members',
      'manage_goals',
      'assign_others',
      'create_events',
    ])
    act(() =>
      box(view, 'Create team events').props.onChange({
        target: { checked: false },
      }),
    )
    await settle()
    expect(onSave).toHaveBeenLastCalledWith(['manage_goals', 'assign_others'])
  })

  it('is read-only for a Member, and says where they differ', () => {
    const view = mount(
      card({ canManage: false, myExceptions: { manage_goals: false } }),
    )
    for (const input of view.root.findAllByType('input'))
      expect(input.props.disabled).toBe(true)
    expect(view.page()).toContain('For you: off')
    expect(view.page()).toContain('The Owner or an Admin can change this.')
  })
})

describe('Handing over', () => {
  const members = [
    person('Olive', 'owner'),
    person('Iqra', 'admin'),
    person('Sam', 'member'),
  ]
  const open = (onTransfer = vi.fn(async () => ({ success: true }))) => {
    const view = mount(
      <TransferOwnershipCard
        workspace={workspace}
        members={members}
        onTransfer={onTransfer}
      />,
    )
    const submitButton = () =>
      view.root.find(n => n.type === 'button' && n.props.type === 'submit')
    return {
      ...view,
      onTransfer,
      choose: (name: string) => {
        act(() =>
          view.root
            .find(
              n => n.type === 'button' && n.props['aria-label'] === 'New Owner',
            )
            .props.onClick(),
        )
        const option = view.root.find(
          n =>
            n.type === 'li' &&
            JSON.stringify(n.props.children, (key, value) =>
              key === '_owner' ? undefined : value,
            ).includes(name),
        )
        act(() => option.props.onClick())
      },
      type: (value: string) =>
        act(() =>
          view.root.findByType('input').props.onChange({ target: { value } }),
        ),
      ready: () => !submitButton().props.disabled,
      submit: async () => {
        act(
          () =>
            void view.root
              .findByType('form')
              .props.onSubmit({ preventDefault: () => {} }),
        )
        await settle()
      },
    }
  }

  it('takes a person and the exact name of the workspace', async () => {
    const view = open()
    expect(view.page()).toContain('Only the new Owner can')
    expect(view.ready()).toBe(false)
    view.type('Design Team')
    expect(view.ready()).toBe(false)
    view.choose('Sam')
    expect(view.ready()).toBe(true)
    view.type('design team')
    expect(view.ready()).toBe(false)
    // Enter in the field does not get around it.
    await view.submit()
    expect(view.onTransfer).not.toHaveBeenCalled()
    view.type(' Design Team ')
    await view.submit()
    expect(view.onTransfer).toHaveBeenCalledWith('Sam')
  })

  it('does not hand over to somebody who left meanwhile', async () => {
    const view = open()
    view.choose('Sam')
    view.type('Design Team')
    view.update(
      <TransferOwnershipCard
        workspace={workspace}
        members={members.slice(0, 2)}
        onTransfer={view.onTransfer}
      />,
    )
    expect(view.ready()).toBe(false)
    await view.submit()
    expect(view.onTransfer).not.toHaveBeenCalled()
  })

  it('says why it failed', async () => {
    const view = open(
      vi.fn(async () => ({ success: false, error: 'No connection.' })),
    )
    view.choose('Iqra')
    view.type('Design Team')
    await view.submit()
    expect(view.page()).toContain('No connection.')
  })

  it('needs somebody to hand it to', () => {
    const view = mount(
      <TransferOwnershipCard
        workspace={workspace}
        members={members.slice(0, 1)}
        onTransfer={async () => ({ success: true })}
      />,
    )
    expect(view.page()).toContain('nobody to hand it to')
    expect(view.root.findAllByType('form')).toHaveLength(0)
  })
})
