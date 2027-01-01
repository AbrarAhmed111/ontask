import { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { create } from 'react-test-renderer'
import { LeaveOrDeleteCard } from '@/components/settings/LeaveOrDeleteCard'
import { act, settle } from '@/test/renderHook'

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ title, children }: { title: string; children: ReactNode }) => (
    <section>
      {title}
      {children}
    </section>
  ),
}))

const mount = (
  props: Partial<Parameters<typeof LeaveOrDeleteCard>[0]> = {},
) => {
  let renderer!: ReturnType<typeof create>
  act(() => {
    renderer = create(
      <LeaveOrDeleteCard
        name="Design Team"
        isOwner
        onLeave={async () => {}}
        onHandOver={() => {}}
        onDelete={async () => ({ success: true })}
        {...props}
      />,
    )
  })
  const page = () => JSON.stringify(renderer.toJSON())
  return { root: renderer.root, page }
}

describe('Leave or delete', () => {
  it('lets anybody but the Owner leave, and not delete', async () => {
    const onLeave = vi.fn(async () => {})
    const view = mount({ isOwner: false, onLeave })
    expect(view.page()).not.toContain('Delete')
    act(() => view.root.findAllByType('button')[0].props.onClick())
    expect(view.page()).toContain('Leave this workspace?')
    expect(onLeave).not.toHaveBeenCalled()
    act(() => view.root.findAllByType('button').at(-1)!.props.onClick())
    await settle()
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it('sends the Owner to hand it over before leaving', () => {
    const onHandOver = vi.fn()
    const view = mount({ onHandOver })
    act(() => view.root.findAllByType('button')[0].props.onClick())
    expect(onHandOver).toHaveBeenCalledTimes(1)
  })

  it('deletes only once the name is typed, and says when it fails', async () => {
    const onDelete = vi.fn(async () => ({ success: false, error: 'Nope' }))
    const view = mount({ onDelete })
    act(() => view.root.findAllByType('button')[1].props.onClick())
    const submit = () =>
      act(() => {
        view.root.findByType('form').props.onSubmit({ preventDefault() {} })
      })
    const type = (value: string) =>
      act(() =>
        view.root.findByType('input').props.onChange({ target: { value } }),
      )
    type('design')
    submit()
    expect(onDelete).not.toHaveBeenCalled()
    type('Design Team ')
    submit()
    await settle()
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(view.page()).toContain('Nope')
  })
})
