import { newVersionIsOut } from '@/lib/navigation/withinWorkspace'

const EVERY_MS = 10 * 60_000
let checkedAt = 0

// Opening a page of a workspace does not reach the server, so this asks now and
// then whether there is a newer OnTask. The next page is then loaded from it.
export async function checkVersion() {
  const mine = process.env.APP_VERSION
  if (!mine || Date.now() - checkedAt < EVERY_MS) return
  checkedAt = Date.now()
  try {
    const response = await fetch('/version', { cache: 'no-store' })
    const theirs = response.ok ? await response.text() : ''
    if (theirs && theirs !== mine) newVersionIsOut()
  } catch {
    // Offline: asked again later.
  }
}
