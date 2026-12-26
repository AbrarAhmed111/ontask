import { afterEach, describe, expect, it, vi } from 'vitest'
import { callAiService } from '@/lib/ai/service'

const answers = (response: Partial<Response>) => {
  const fetched = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetched)
  return fetched
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('callAiService', () => {
  it('shows its token when there is one', async () => {
    vi.stubEnv('ONTASK_LLM_SERVICE_URL', 'https://ai.example/')
    vi.stubEnv('ONTASK_LLM_SERVICE_TOKEN', '')
    const fetched = answers({ ok: true, json: async () => ({ a: 1 }) })
    expect(await callAiService('/api/ask', {}, 1000)).toEqual({ a: 1 })
    expect(fetched.mock.calls[0][0]).toBe('https://ai.example/api/ask')
    expect(fetched.mock.calls[0][1].headers).not.toHaveProperty('Authorization')
    vi.stubEnv('ONTASK_LLM_SERVICE_TOKEN', 'secret')
    await callAiService('/api/ask', {}, 1000)
    expect(fetched.mock.calls[1][1].headers.Authorization).toBe('Bearer secret')
  })

  it('answers null instead of failing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('ONTASK_LLM_SERVICE_URL', '')
    expect(await callAiService('/x', {}, 1000)).toBeNull()
    vi.stubEnv('ONTASK_LLM_SERVICE_URL', 'https://ai.example')
    answers({ ok: false, status: 500 })
    expect(await callAiService('/x', {}, 1000)).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await callAiService('/x', {}, 1000)).toBeNull()
  })
})
