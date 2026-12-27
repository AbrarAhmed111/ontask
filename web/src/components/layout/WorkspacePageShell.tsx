'use client'

import { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { useOpenPage } from '@/hooks/useOpenPage'
import { Header } from '@/components/layout/Header'
import { Footer } from '@/components/layout/Footer'
import { WorkspaceSkeleton } from '@/components/workspaces/WorkspaceSkeleton'
import { PullToRefresh } from '@/components/ui/PullToRefresh'
import { useAuthGuard } from '@/hooks/useAuthGuard'
import type { AuthUser } from '@/hooks/useAuth'
import { PERSONAL_WORKSPACE_PATH } from '@/lib/workspaces'

// Shared chrome for the /workspaces hub. Signed-out visitors never get this
// far (the middleware sends them to the sign-in prompt on `/`; the guard
// below is the client-side backstop), so by the time this shell's content is
// shown, `user` is guaranteed non-null.
export function WorkspacePageShell({
  notice,
  onDismissNotice,
  children,
}: {
  notice?: string
  onDismissNotice?: () => void
  children: (context: { user: AuthUser }) => ReactNode
}) {
  const { user, ready, handleLogout } = useAuthGuard()
  const openPage = useOpenPage()

  if (!ready || !user) {
    return <WorkspaceSkeleton />
  }

  return (
    <main className="min-h-screen overflow-x-hidden bg-page text-ink">
      <PullToRefresh />
      <Header
        user={user}
        onOpenPersonal={() => openPage(PERSONAL_WORKSPACE_PATH)}
        onLogout={handleLogout}
      />
      <div className="mx-auto w-[min(1120px,calc(100%-32px))] pb-16 pt-10 max-sm:pt-4">
        {notice && (
          <div className="mb-6 flex items-center gap-2 rounded-xl border border-sage/40 bg-sage/10 px-4 py-3 text-xs text-forest animate-[fadeIn_180ms_ease-out]">
            <Check size={16} />
            <span>{notice}</span>
            {onDismissNotice && (
              <button
                type="button"
                className="ml-auto text-forest/60 hover:text-forest"
                onClick={onDismissNotice}
              >
                Dismiss
              </button>
            )}
          </div>
        )}
        {children({ user })}
      </div>
      <Footer />
    </main>
  )
}
