'use client'

import { useId } from 'react'
import {
  type CookieAnswer,
  setCookieChoice,
  useCookieChoice,
} from '@/lib/cookieChoice'

const OPTIONS: { value: CookieAnswer; label: string }[] = [
  { value: 'necessary', label: 'Only necessary' },
  { value: 'accepted', label: 'Accept Google’s quick sign-in too' },
]

// To change the answer later, on the Cookie Policy page. Applies at once.
export function CookieChoiceControl() {
  const name = useId()
  const choice = useCookieChoice()

  return (
    <fieldset className="rounded-xl border border-line p-4">
      <legend className="px-1 text-sm font-semibold">Cookies you allow</legend>
      {OPTIONS.map(({ value, label }) => (
        <label
          key={value}
          className="flex cursor-pointer items-center gap-2.5 py-1 text-sm"
        >
          <input
            type="radio"
            name={name}
            value={value}
            checked={choice === value}
            onChange={() => setCookieChoice(value)}
            className="h-4 w-4 accent-forest"
          />
          {label}
        </label>
      ))}
    </fieldset>
  )
}
