// Calls to the AI service (llm/), server side. Everything it is asked for has
// a way to do without, so a call that fails, is slow or is not set up answers
// null instead of throwing.

// The service refuses strangers once its SERVICE_TOKEN is set; this is the same
// value on our side.
export function aiServiceHeaders(): Record<string, string> {
  const token = process.env.ONTASK_LLM_SERVICE_TOKEN
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

export async function callAiService<T>(
  path: string,
  body: unknown,
  timeoutMs: number,
): Promise<T | null> {
  const serviceUrl = process.env.ONTASK_LLM_SERVICE_URL
  if (!serviceUrl) return null
  try {
    const response = await fetch(`${serviceUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: aiServiceHeaders(),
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

// The same for an answer that comes in pieces. Gives the service's own answer,
// whatever its status, so that the caller can tell "not there" from "no".
export async function openAiStream(
  path: string,
  body: unknown,
  signal: AbortSignal,
): Promise<Response | null> {
  const serviceUrl = process.env.ONTASK_LLM_SERVICE_URL
  if (!serviceUrl) return null
  try {
    return await fetch(`${serviceUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: aiServiceHeaders(),
      body: JSON.stringify(body),
      signal,
      cache: 'no-store',
    })
  } catch (error) {
    if (!signal.aborted) console.error(`[ai] ${path} failed:`, error)
    return null
  }
}
