'use client'

import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { authInputClass } from '@/components/auth/RequestResetForm'

export function PasswordField({
  label,
  hint,
  value,
  onChange,
  autoComplete,
  autoFocus,
}: {
  label: string
  hint?: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  autoFocus?: boolean
}) {
  const [shown, setShown] = useState(false)
  const Icon = shown ? EyeOff : Eye
  return (
    <div className="relative">
      <label className="block text-xs font-semibold text-ink">
        {label}
        {hint && <span className="font-normal text-muted"> ({hint})</span>}
        <input
          required
          autoFocus={autoFocus}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={event => onChange(event.target.value)}
          className={`${authInputClass} pr-12`}
        />
      </label>
      <button
        type="button"
        aria-label={shown ? 'Hide password' : 'Show password'}
        onClick={() => setShown(!shown)}
        className="absolute bottom-0 right-0 grid h-11 w-11 place-items-center rounded-lg text-muted transition hover:text-ink"
      >
        <Icon size={17} />
      </button>
    </div>
  )
}
