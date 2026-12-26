import { useSyncExternalStore } from 'react'

// Below Tailwind's `sm`. Where only spacing or visibility differs, use the
// `max-sm:` and `sm:` classes instead: they are right from the first paint.
export const PHONE_QUERY = '(max-width: 639.98px)'

// There is no window, or one without this, where components are tested.
const phoneQuery = () => globalThis.window?.matchMedia?.(PHONE_QUERY)
const matches = () => phoneQuery()?.matches ?? false

const subscribe = (listener: () => void) => {
  const query = phoneQuery()
  if (!query) return () => {}
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

// Whether the screens are laid out as a phone app. False on the server.
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, matches, () => false)
}
