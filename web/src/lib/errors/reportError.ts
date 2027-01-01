// Not ours to fix: the connection, a request we stopped ourselves, a file from
// before a new version, a browser's own notice, or an extension.
const NOT_OURS =
  /failed to fetch|networkerror|load failed|aborterror|aborted|loading chunk|chunkloaderror|resizeobserver|^script error|extension:\/\//i
const MOST_PER_PAGE = 5
const sent = new Set<string>()

export function reportError(error: unknown) {
  if (process.env.NODE_ENV !== 'production') return
  const message =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  if (NOT_OURS.test(message) || sent.has(message) || sent.size >= MOST_PER_PAGE)
    return
  sent.add(message)
  void fetch('/api/client-error', {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, place: location.pathname }),
  }).catch(() => {})
}
