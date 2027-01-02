import { ReactNode } from 'react'
import { Mail } from 'lucide-react'
import { CopyButton } from '@/components/ui/CopyButton'
import { ROLE_LABELS, isAdminRole } from '@/lib/access'
import type { WorkspaceRole } from '@/types/workspace'

export const ProfileSection = ({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) => (
  <section className="mt-6">
    <div className="mb-2 flex min-h-6 items-center justify-between gap-3">
      <h3 className="text-xs font-bold text-ink">{title}</h3>
      {action}
    </div>
    {children}
  </section>
)

export const RoleBadge = ({ role }: { role: WorkspaceRole }) => (
  <span
    className={`shrink-0 rounded-full px-2.5 py-1 text-detail font-semibold capitalize ${isAdminRole(role) ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]' : 'bg-slate-100 text-muted'}`}
  >
    {ROLE_LABELS[role]}
  </span>
)

export const EmailRow = ({ email }: { email: string }) => (
  <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5">
    <Mail size={14} aria-hidden className="shrink-0 text-muted" />
    <a
      href={`mailto:${email}`}
      title={email}
      className="min-w-0 flex-1 truncate text-xs font-semibold text-ink hover:text-[var(--ws-accent,#375b4b)] hover:underline max-sm:text-sm"
    >
      {email}
    </a>
    <CopyButton value={email} />
  </div>
)
