import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PushPrompt, offersPush } from './PushPrompt'

describe('the offer to turn on notifications', () => {
  const device = {
    installed: true,
    support: 'ready',
    permission: 'default',
    hidden: false,
  } as const

  it('is made in the installed app, where it can work', () => {
    expect(offersPush(device)).toBe(true)
    expect(offersPush({ ...device, permission: 'granted' })).toBe(true)
    expect(offersPush({ ...device, installed: false })).toBe(false)
    expect(offersPush({ ...device, support: 'off-site' })).toBe(false)
    expect(offersPush({ ...device, permission: 'denied' })).toBe(false)
    expect(offersPush({ ...device, hidden: true })).toBe(false)
  })

  it('is not in the page the server sends', () => {
    expect(renderToStaticMarkup(<PushPrompt userId="sam" />)).toBe('')
  })
})
