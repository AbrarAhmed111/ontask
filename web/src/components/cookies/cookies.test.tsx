import type { ComponentProps } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ usePathname: () => '/' }))
// The real one watches the screen, which this test doesn't have.
vi.mock('next/link', () => ({
  default: (props: ComponentProps<'a'>) => <a {...props} />,
}))

const values = new Map<string, string>()

beforeEach(() => {
  values.clear()
  vi.resetModules()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('document', { cookie: '' })
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
})
afterEach(() => vi.unstubAllGlobals())

async function show() {
  const { CookieNotice } = await import('@/components/cookies/CookieNotice')
  let view!: ReactTestRenderer
  act(() => {
    view = create(<CookieNotice />)
  })
  return view
}

describe('the cookie card', () => {
  it('is not in the page the server sends', async () => {
    const { CookieNotice } = await import('@/components/cookies/CookieNotice')
    expect(renderToStaticMarkup(<CookieNotice />)).toBe('')
  })

  it.each([
    ['Only necessary', 'necessary'],
    ['Accept', 'accepted'],
  ])('%s is saved and puts the card away', async (label, saved) => {
    const view = await show()
    const button = view.root.find(
      node => node.type === 'button' && node.props.children === label,
    )
    act(() => button.props.onClick())
    expect(values.get('ontask-cookies-v1')).toBe(saved)
    expect(view.toJSON()).toBeNull()
  })

  it('stays away on the next visit', async () => {
    values.set('ontask-cookies-v1', 'necessary')
    expect((await show()).toJSON()).toBeNull()
  })
})
