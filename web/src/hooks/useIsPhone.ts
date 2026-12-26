import { useSyncExternalStore } from 'react'

// Below Tailwind's `sm`. Where only spacing or visibility differs, use the
// `max-sm:` and `sm:` classes instead: they are right from the first paint.
export const PHONE_QUERY = '(max-width: 639.98px)'

const subscribe = (listener: () => void) => {
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

// Whether the screens are laid out as a phone app. False on the server.
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  )
}
