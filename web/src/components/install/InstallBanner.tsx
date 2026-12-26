'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import { X } from 'lucide-react'
import { InstallButton } from '@/components/install/InstallButton'
import { type InstallState, useInstall } from '@/hooks/useInstall'
import { pushSupport } from '@/lib/alerts/device'
import { installHidden, hideInstall } from '@/lib/alerts/installNotice'

// Only where installing is known to work, and until somebody says no. Settings
// keeps the way to do it later.
export const showsBanner = (install: InstallState, hidden: boolean) =>
  !hidden && ['offered', 'installing', 'apple'].includes(install)

export function InstallBanner() {
  const install = useInstall()
  // Hidden until this device's answer has been read.
  const [hidden, setHidden] = useState(true)
  useEffect(() => setHidden(installHidden()), [])

  if (!showsBanner(install, hidden)) return null
  return (
    <section
      aria-label="Install OnTask"
      className="mb-8 flex flex-col gap-4 rounded-2xl border border-sage/40 bg-sage/10 p-5 animate-[fadeIn_220ms_ease-out] sm:flex-row sm:items-center"
    >
      <Image
        src="/icons/icon-192.png"
        alt=""
        width={48}
        height={48}
        className="shrink-0 rounded-xl"
      />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-bold text-ink">Keep OnTask one tap away</h2>
        <p className="mt-1 max-w-xl text-xs leading-5 text-muted">
          Install it on this device to open it in its own window, from its own
          icon.
          {pushSupport() !== 'off-site' &&
            ' It can alert you while it is closed.'}{' '}
          Pages you opened before stay readable without a connection.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <InstallButton className="inline-flex items-center gap-2 rounded-lg bg-forest px-3.5 py-2.5 text-xs font-semibold text-on-accent transition hover:opacity-90" />
        <button
          type="button"
          aria-label="Hide this"
          className="grid h-9 w-9 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
          onClick={() => {
            hideInstall()
            setHidden(true)
          }}
        >
          <X size={16} />
        </button>
      </div>
    </section>
  )
}
