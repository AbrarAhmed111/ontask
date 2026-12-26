'use client'

import Image from 'next/image'
import Link from 'next/link'
import fullLogo from '@/assets/img/Full-logo.png'
import { Home } from 'lucide-react'
import { AccountMenu } from '@/components/layout/AccountMenu'
import { CommandPalette } from '@/components/planning/CommandPalette'
import { Avatar } from '@/components/ui/Avatar'
import type { AuthUser } from '@/hooks/useAuth'

// The bar of the /workspaces hub.
export function Header({
  user,
  onOpenPersonal,
  onLogout,
}: {
  user: AuthUser
  onOpenPersonal: () => void
  onLogout: () => void
}) {
  return (
    <header className="mx-auto mt-[env(safe-area-inset-top)] flex h-[76px] max-sm:h-14 max-sm:border-transparent w-[min(1120px,calc(100%-32px))] items-center justify-between border-b border-line">
      <Link href="/" aria-label="OnTask home page">
        <Image
          src={fullLogo}
          alt="OnTask"
          priority
          className="h-11 w-[122px] max-sm:h-9 max-sm:w-[100px] rounded-xl bg-brand px-2.5 py-1.5 object-contain"
        />
      </Link>
      <div className="flex items-center gap-2.5 max-sm:gap-1">
        <div className="hidden items-center gap-2 rounded-full border border-line bg-surface/60 px-3 py-2 text-[11px] text-muted sm:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-coral" /> Today{' '}
          <b className="text-ink">
            {new Date().toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
            })}
          </b>
        </div>
        <button
          type="button"
          onClick={onOpenPersonal}
          aria-label="Go to your Personal Workspace"
          className="flex items-center gap-1.5 rounded-full border border-line bg-surface/60 px-2.5 py-2 text-[11px] font-semibold text-forest transition hover:border-forest max-sm:h-11 max-sm:w-11 max-sm:justify-center max-sm:border-transparent max-sm:bg-transparent max-sm:text-ink max-sm:[&>svg]:h-5 max-sm:[&>svg]:w-5 sm:px-3"
        >
          <Home size={14} /> <span className="hidden sm:inline">Personal</span>
        </button>
        <CommandPalette
          userId={user.id}
          className="rounded-full border-line bg-surface/60 text-forest hover:border-forest max-sm:h-11 max-sm:w-11 max-sm:border-transparent max-sm:bg-transparent max-sm:text-ink max-sm:[&>svg]:h-5 max-sm:[&>svg]:w-5"
        />
        <AccountMenu
          user={user}
          onLogout={onLogout}
          renderTrigger={({ toggle }) => (
            <button
              type="button"
              aria-label="Account menu"
              onClick={toggle}
              className="h-9 w-9 overflow-hidden rounded-full border border-line transition hover:border-forest"
            >
              <Avatar person={user} className="h-full w-full text-xs" />
            </button>
          )}
        />
      </div>
    </header>
  )
}
