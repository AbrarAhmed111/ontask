// Calls to ontask-llm's playful commentary endpoints (api/insights/members,
// api/commentary/live). Every caller has a deterministic fallback, so these
// return null instead of throwing when the service isn't configured, is slow,
// or answers with something unexpected.

export type ServiceInsight = {
  user_id: string | null
  kind: 'praise' | 'workload' | 'fun' | 'team'
  text: string
}

export type ServiceLiveComment = {
  key: string
  text: string
  source: 'ai' | 'rules'
}

async function post<T>(
  path: string,
  body: unknown,
  timeoutMs: number,
): Promise<T | null> {
  const serviceUrl = process.env.ONTASK_LLM_SERVICE_URL
  if (!serviceUrl) return null
  try {
    const response = await fetch(`${serviceUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      console.error(`[ai] ${path} answered ${response.status}`)
      return null
    }
    return (await response.json()) as T
  } catch (error) {
    console.error(`[ai] ${path} failed:`, error)
    return null
  }
}

const KINDS = new Set(['praise', 'workload', 'fun', 'team'])

export async function fetchMemberInsights(input: {
  workspace_name: string
  period_label: string
  members: unknown[]
  max_insights?: number
}): Promise<{ insights: ServiceInsight[]; source: 'ai' | 'rules' } | null> {
  const data = await post<{ insights?: unknown; source?: unknown }>(
    '/api/insights/members',
    input,
    25_000,
  )
  if (!data || !Array.isArray(data.insights)) return null
  const insights = data.insights.filter(
    (item): item is ServiceInsight =>
      !!item &&
      typeof item === 'object' &&
      typeof (item as ServiceInsight).text === 'string' &&
      KINDS.has((item as ServiceInsight).kind),
  )
  if (insights.length === 0) return null
  return { insights, source: data.source === 'ai' ? 'ai' : 'rules' }
}

export async function fetchLiveComments(input: {
  workspace_name: string
  moments: unknown[]
}): Promise<ServiceLiveComment[] | null> {
  const data = await post<{ comments?: unknown }>(
    '/api/commentary/live',
    input,
    12_000,
  )
  if (!data || !Array.isArray(data.comments)) return null
  return data.comments.filter(
    (item): item is ServiceLiveComment =>
      !!item &&
      typeof item === 'object' &&
      typeof (item as ServiceLiveComment).key === 'string' &&
      typeof (item as ServiceLiveComment).text === 'string',
  )
}
