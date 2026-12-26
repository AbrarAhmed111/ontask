import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkspaceSidebar } from '@/components/workspaces/WorkspaceSidebar'
import { setSidebarMode, SidebarMode } from '@/lib/sidebarMode'
import { sectionsOf } from '@/lib/workspaceSections'

type ButtonProps = { 'aria-label'?: string; children: unknown[] }

// A button's accessible name: its label, else the text after its icon or dot.
function nameOf(props: ButtonProps): string {
  if (props['aria-label']) return props['aria-label']
  const text = props.children.at(-1) as string | { props: { children: string } }
  return typeof text === 'string' ? text : text.props.children
}

const onSectionChange = vi.fn()
// The name of the button focused last.
let focused: string | null = null
let view: ReactTestRenderer

beforeEach(() => {
  onSectionChange.mockClear()
  focused = null
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', {
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
})
afterEach(() => {
  act(() => view.unmount())
  vi.unstubAllGlobals()
})

function render(mode: SidebarMode) {
  setSidebarMode(mode)
  act(() => {
    view = create(
      <WorkspaceSidebar
        items={sectionsOf({ isPersonal: false, eventsOff: false })}
        highlighted="tasks"
        onSectionChange={onSectionChange}
      />,
      {
        createNodeMock: element => ({
          focus: () => {
            focused = nameOf(element.props as ButtonProps)
          },
        }),
      },
    )
  })
}

const aside = () => view.root.findByType('aside')
const trigger = () => view.root.findByProps({ 'aria-haspopup': 'menu' })
const options = () => view.root.findAllByProps({ role: 'menuitemradio' })
const button = (name: string) =>
  view.root
    .findAllByType('button')
    .filter(found => !found.props['aria-hidden'])
    .find(found => nameOf(found.props as ButtonProps) === name)!
const checked = () =>
  options()
    .filter(item => item.props['aria-checked'])
    .map(item => nameOf(item.props as ButtonProps))
const openMenu = () => act(() => trigger().props.onClick())
const press = (name: string, key: string) =>
  act(() => button(name).props.onKeyDown({ key, preventDefault: () => {} }))

it.each([
  ['expanded', 'true', 'w-56'],
  ['collapsed', 'false', 'w-[68px]'],
  // Opens over the page, so the page keeps the narrow width.
  ['hover', 'hover', 'w-[68px]'],
] as const)('%s: open is %s and it takes %s', (mode, open, width) => {
  render(mode)
  expect(aside().props['data-open']).toBe(open)
  expect(aside().props.className.split(' ')).toContain(width)
})

it('names every page, with a tooltip only while the names stay hidden', () => {
  render('collapsed')
  expect(button('Tasks').props.title).toBe('Tasks')
  act(() => setSidebarMode('expanded'))
  expect(button('Tasks').props.title).toBeUndefined()
  act(() => button('Tasks').props.onClick())
  expect(onSectionChange).toHaveBeenCalledWith('tasks')
})

it('offers the three modes and applies one at once', () => {
  render('collapsed')
  expect(options()).toHaveLength(0)
  openMenu()
  expect(options().map(item => nameOf(item.props as ButtonProps))).toEqual([
    'Expanded',
    'Collapsed',
    'Expand on hover',
  ])
  expect(checked()).toEqual(['Collapsed'])
  expect(focused).toBe('Collapsed')

  act(() => button('Expanded').props.onClick())
  expect(aside().props['data-open']).toBe('true')
  expect(options()).toHaveLength(0)
  expect(focused).toBe('Sidebar control')
  openMenu()
  expect(checked()).toEqual(['Expanded'])
})

it('stays open under its own menu while it expands on hover', () => {
  render('hover')
  openMenu()
  expect(aside().props['data-open']).toBe('true')
  press('Expand on hover', 'Escape')
  expect(aside().props['data-open']).toBe('hover')
})

it('works from the keyboard', () => {
  render('collapsed')
  openMenu()
  press('Collapsed', 'ArrowDown')
  expect(focused).toBe('Expand on hover')
  press('Expand on hover', 'ArrowDown')
  expect(focused).toBe('Expanded')
  press('Expanded', 'ArrowUp')
  expect(focused).toBe('Expand on hover')
  press('Expand on hover', 'Home')
  expect(focused).toBe('Expanded')
  press('Expanded', 'End')
  expect(focused).toBe('Expand on hover')
  press('Expand on hover', 'Escape')
  expect(options()).toHaveLength(0)
  expect(focused).toBe('Sidebar control')
  expect(aside().props['data-open']).toBe('false')
})
