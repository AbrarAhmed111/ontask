import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppearanceControl } from '@/components/appearance/AppearanceControl'
import { setAppearance } from '@/lib/appearance/appearance'

const toggle = vi.fn()

beforeEach(() => {
  toggle.mockClear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', {
    localStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: false }),
  })
  vi.stubGlobal('document', {
    documentElement: { classList: { toggle } },
    querySelector: () => null,
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const selected = (view: ReactTestRenderer) =>
  view.root
    .findAllByType('input')
    .filter(input => input.props.checked)
    .map(input => input.props.value)

it('is a named group of three radio buttons, starting on Light', () => {
  const html = renderToStaticMarkup(<AppearanceControl />)
  expect(html).toContain('<legend class="sr-only">Appearance</legend>')
  expect(html.match(/type="radio"/g)).toHaveLength(3)
  expect(html).toMatch(/checked="" value="light"|value="light" checked=""/)
})

it('applies a choice at once and follows one made elsewhere', () => {
  let view!: ReactTestRenderer
  act(() => {
    view = create(<AppearanceControl />)
  })
  expect(selected(view)).toEqual(['light'])

  act(() => {
    view.root.findByProps({ value: 'dark' }).props.onChange()
  })
  expect(selected(view)).toEqual(['dark'])
  expect(toggle).toHaveBeenLastCalledWith('dark', true)

  act(() => setAppearance('system'))
  expect(selected(view)).toEqual(['system'])
  expect(toggle).toHaveBeenLastCalledWith('dark', false)
  act(() => view.unmount())
})
