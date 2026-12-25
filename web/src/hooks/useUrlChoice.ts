import { useCallback } from 'react'
import { useSearchParams } from 'next/navigation'

// One of a few choices, kept in the page's address (`?view=calendar`) so a
// refresh, a bookmark and a shared link all keep it. The first choice is the
// default and leaves the address plain. Reading the address needs a Suspense
// boundary above the caller.
export function useUrlChoice<T extends string>(
  name: string,
  choices: readonly [T, ...T[]],
): [T, (value: T) => void] {
  const asked = useSearchParams().get(name)
  const value = choices.find(choice => choice === asked) ?? choices[0]
  const fallback = choices[0]
  const choose = useCallback(
    (next: T) => {
      const params = new URLSearchParams(window.location.search)
      if (next === fallback) params.delete(name)
      else params.set(name, next)
      const query = params.toString()
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}`,
      )
    },
    [name, fallback],
  )
  return [value, choose]
}
