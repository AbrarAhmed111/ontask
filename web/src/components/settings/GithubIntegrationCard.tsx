'use client'

import { ReactNode, Suspense, useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Check,
  ExternalLink,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react'
import type { GithubAccount, GithubRepository } from '@/types/workspace'
import Image from 'next/image'
import githubIcon from '@/assets/img/github-icon.png'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import { useOptionalWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SelectMenu } from '@/components/ui/SelectMenu'
import {
  GithubRepositoryOption,
  useWorkspaceGithub,
} from '@/hooks/useWorkspaceGithub'
import { CONNECTION_STATUS_MESSAGES } from '@/lib/development/tracking'
import {
  InstallationChoiceOption,
  readInstallationChoice,
} from '@/lib/integrations/github/installationChoice'
import { showSuccessToast } from '@/lib/toast'

const LINK_CLASS =
  'inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] hover:underline disabled:opacity-50'
const QUIET_LINK_CLASS =
  'text-[11px] font-semibold text-muted transition hover:text-ink disabled:opacity-50'

function GithubLogo({
  className = 'h-[18px] w-[18px]',
}: {
  className?: string
}) {
  return (
    <Image
      src={githubIcon}
      alt=""
      width={18}
      height={18}
      className={`${className} dark:invert`}
    />
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
        {label}
      </p>
      <div className="min-w-0 text-right text-xs font-bold text-ink">
        {children}
      </div>
    </div>
  )
}

// `?github_choose=<signed list>`: after authorizing, the callback found several
// GitHub accounts with the OnTask app that this GitHub user can access, and the
// person picks one. Read once, then dropped from the URL. Its own component so
// `useSearchParams` sits inside its own Suspense boundary.
function InstallationChoiceFromUrl({
  onChoice,
}: {
  onChoice: (token: string, options: InstallationChoiceOption[]) => void
}) {
  const params = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const token = params?.get('github_choose') ?? null

  useEffect(() => {
    if (!token) return
    const options = readInstallationChoice(token)
    if (options) onChoice(token, options)
    const next = new URLSearchParams(params?.toString())
    next.delete('github_choose')
    const query = next.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [token, onChoice, params, pathname, router])

  return null
}

// The GitHub card while the Development module is off: GitHub only feeds
// Development tracking, so nothing is loaded -- it just says how to turn it on.
export function GithubIntegrationOffCard({
  canManage,
  onOpenModules,
  className = '',
}: {
  canManage: boolean
  onOpenModules?: () => void
  className?: string
}) {
  return (
    <SettingsCard
      iconNode={<GithubLogo />}
      title="GitHub"
      className={className}
    >
      <div className="space-y-3 px-5 py-4">
        <p className="text-xs leading-5 text-muted">
          Development is off for this workspace. GitHub tracks the branches and
          Pull Requests of Development Tasks, so turn Development on in Modules
          to connect a repository.
        </p>
        {canManage ? (
          onOpenModules && (
            <button
              type="button"
              onClick={onOpenModules}
              className={LINK_CLASS}
            >
              Go to Modules
            </button>
          )
        ) : (
          <p className="text-[10px] leading-4 text-muted">
            The Owner or an Admin can turn Development on.
          </p>
        )}
      </div>
    </SettingsCard>
  )
}

type GithubHook = ReturnType<typeof useWorkspaceGithub>

// One linked GitHub account: its repositories, status and what an Admin can
// change about it. Keeps its own busy/error state, so one account's work never
// blocks another's.
function AccountSection({
  account,
  github,
  canManage,
  first,
}: {
  account: GithubAccount
  github: GithubHook
  canManage: boolean
  first: boolean
}) {
  const installationId = account.installationId
  const [repositories, setRepositories] = useState<
    GithubRepositoryOption[] | null
  >(null)
  const [totalRepositories, setTotalRepositories] = useState(0)
  // This account's page on GitHub, where repository access is changed.
  const [manageUrl, setManageUrl] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [removing, setRemoving] = useState<GithubRepository | null>(null)

  const accountName = account.accountLogin ?? `GitHub account ${installationId}`
  const connected = account.status === 'connected'
  const needsReinstall =
    account.status === 'disconnected' ||
    account.status === 'repository_access_lost'
  const choosing =
    canManage &&
    (repositories !== null || account.status === 'repository_required')
  const trackedIds = new Set(account.repositories.map(repo => repo.id))
  const addable = (repositories ?? []).filter(repo => !trackedIds.has(repo.id))

  const loadRepositories = async () => {
    setBusy(true)
    setError(null)
    const result = await github.listRepositories(installationId)
    setBusy(false)
    if (!result.success) {
      setError(result.error)
      return
    }
    setRepositories(result.repositories)
    setTotalRepositories(result.total)
    setManageUrl(result.manageUrl)
    setSelectedId(
      String(
        result.repositories.find(repo => !trackedIds.has(repo.id))?.id ?? '',
      ),
    )
  }

  const saveRepository = async () => {
    if (!selectedId) return
    setBusy(true)
    setError(null)
    const result = await github.addRepository(
      Number(selectedId),
      installationId,
    )
    setBusy(false)
    if (!result.success) {
      setError(result.error)
      return
    }
    setRepositories(null)
    showSuccessToast('Repository added.')
  }

  const removeRepository = async (repository: GithubRepository) => {
    setRemoving(null)
    setBusy(true)
    setError(null)
    const result = await github.removeRepository(repository.id)
    setBusy(false)
    if (!result.success) {
      setError(result.error)
      return
    }
    showSuccessToast(`Stopped tracking ${repository.fullName}.`)
  }

  const disconnect = async () => {
    setConfirmingDisconnect(false)
    setBusy(true)
    const result = await github.disconnect(installationId)
    setBusy(false)
    if (!result.success) setError(result.error)
    else showSuccessToast(`${accountName} disconnected.`)
  }

  return (
    <div className={first ? '' : 'border-t border-line/70'}>
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <p className="flex min-w-0 items-center gap-2 text-xs font-bold text-ink">
          <GithubLogo className="h-4 w-4 shrink-0" />
          <span className="truncate">{accountName}</span>
        </p>
        {canManage && (
          <Button
            variant="ghost"
            onClick={() => setConfirmingDisconnect(true)}
            disabled={busy}
            className="shrink-0 px-2.5 py-1.5"
          >
            <LogOut size={13} /> Disconnect
          </Button>
        )}
      </div>
      {error && <ErrorBanner variant="flush">{error}</ErrorBanner>}

      <div className="divide-y divide-line/70">
        <div className="px-5 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
            {account.repositories.length > 1
              ? `Repositories (${account.repositories.length})`
              : 'Repository'}
          </p>
          {account.repositories.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted">Not chosen yet</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {account.repositories.map(repo => (
                <li
                  key={repo.id}
                  className="flex items-center gap-2 rounded-lg border border-line/80 bg-surface/70 px-3 py-2"
                >
                  <GithubLogo className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-xs font-bold text-ink">
                    {repo.url ? (
                      <a
                        href={repo.url}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:underline"
                      >
                        {repo.fullName}
                      </a>
                    ) : (
                      repo.fullName
                    )}
                  </span>
                  {repo.status !== 'connected' && (
                    <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                      No access
                    </span>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setRemoving(repo)}
                      disabled={busy}
                      aria-label={`Stop tracking ${repo.fullName}`}
                      className="shrink-0 rounded-md p-1 text-muted transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                    >
                      <X size={13} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Row label="Status">
          {connected ? (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <Check size={13} /> Connected
            </span>
          ) : (
            <span className="font-semibold text-amber-700">
              {CONNECTION_STATUS_MESSAGES[account.status]}
            </span>
          )}
        </Row>
        {connected && (
          <Row label="Tracking">
            <span className="flex flex-col items-end gap-0.5 font-semibold">
              {['Branches', 'Pull Requests', 'Automatic status updates'].map(
                item => (
                  <span
                    key={item}
                    className="inline-flex items-center gap-1 text-[11px]"
                  >
                    <Check size={12} className="text-emerald-600" />
                    {item}
                  </span>
                ),
              )}
            </span>
          </Row>
        )}
      </div>

      {canManage && (
        <div className="space-y-3 border-t border-line/70 px-5 py-4">
          {needsReinstall && (
            <a href={github.connectUrl} className={LINK_CLASS}>
              <RefreshCw size={13} /> Reconnect on GitHub
            </a>
          )}
          {choosing ? (
            repositories === null ? (
              <Button
                variant="secondary"
                onClick={() => void loadRepositories()}
                disabled={busy}
              >
                {busy && <Loader2 size={13} className="animate-spin" />}
                Choose a repository
              </Button>
            ) : addable.length === 0 ? (
              <div className="space-y-2">
                <p className="text-[11px] leading-5 text-muted">
                  {repositories.length === 0
                    ? 'The OnTask app can’t see any repositories on this account yet. Grant it access to the repository on GitHub, then come back and refresh.'
                    : 'Every repository the OnTask app can see is already tracked. Grant it access to more on GitHub, then refresh.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  {manageUrl && (
                    <a
                      href={manageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={LINK_CLASS}
                    >
                      <ExternalLink size={12} /> Grant access on GitHub
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadRepositories()}
                    disabled={busy}
                    className={LINK_CLASS}
                  >
                    <RefreshCw size={12} /> Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepositories(null)}
                    className={QUIET_LINK_CLASS}
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <SelectMenu
                  label="Repository"
                  value={selectedId}
                  onChange={setSelectedId}
                  options={addable.map(repo => ({
                    value: String(repo.id),
                    label: repo.fullName,
                    description: repo.private ? 'Private' : 'Public',
                    icon: <GithubLogo className="h-4 w-4" />,
                  }))}
                  className="min-w-0 flex-1"
                />
                <Button
                  onClick={() => void saveRepository()}
                  disabled={busy || !selectedId}
                >
                  {account.repositories.length > 0 ? 'Add' : 'Save'}
                </Button>
                {account.repositories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRepositories(null)}
                    className={QUIET_LINK_CLASS}
                  >
                    Cancel
                  </button>
                )}
                {totalRepositories > repositories.length && (
                  <p className="w-full text-[10px] text-muted">
                    Showing the first {repositories.length} of{' '}
                    {totalRepositories} repositories.
                  </p>
                )}
                {manageUrl && (
                  <a
                    href={manageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={`${LINK_CLASS} w-full`}
                  >
                    <ExternalLink size={12} /> Missing a repository? Manage
                    access on GitHub
                  </a>
                )}
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={() => void loadRepositories()}
              disabled={busy}
              className={LINK_CLASS}
            >
              <Plus size={12} /> Add a repository
            </button>
          )}
        </div>
      )}

      {removing && (
        <ConfirmModal
          title={`Stop tracking ${removing.fullName}?`}
          message="OnTask stops following branches and Pull Requests in this repository. Its Development Tasks keep their history and show Needs Attention until the repository is added back. Nothing changes on GitHub."
          confirmLabel="Stop tracking"
          onConfirm={() => void removeRepository(removing)}
          onClose={() => setRemoving(null)}
        />
      )}

      {confirmingDisconnect && (
        <ConfirmModal
          title={`Disconnect ${accountName}?`}
          message="OnTask will stop tracking the branches and Pull Requests of this account's repositories in this workspace. Development Tasks and what was already tracked are kept, and the other GitHub accounts stay connected. The OnTask app stays installed on GitHub until you remove it there."
          confirmLabel="Disconnect"
          onConfirm={() => void disconnect()}
          onClose={() => setConfirmingDisconnect(false)}
        />
      )}
    </div>
  )
}

// Settings -> Development -> GitHub, for THIS workspace only (the settings page
// renders it keyed by workspace, so nothing carries over from another one).
// A workspace can link several GitHub accounts (or organisations); each one
// shows its own repositories. Every member can see what is tracked; only the
// Owner and Admins link accounts, pick repositories or disconnect -- the server routes
// check that again. Linking goes through GitHub's authorize screen and, only if
// needed, installing the OnTask app; no token is ever pasted or stored.
export function GithubIntegrationCard({
  workspaceId,
  canManage,
  className = '',
}: {
  workspaceId: string
  canManage: boolean
  className?: string
}) {
  const userId = useOptionalWorkspaceDetail()?.user?.id
  const github = useWorkspaceGithub(workspaceId, userId, true)
  const { accounts } = github
  const [choice, setChoice] = useState<{
    token: string
    options: InstallationChoiceOption[]
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onChoice = useCallback(
    (token: string, options: InstallationChoiceOption[]) =>
      setChoice({ token, options }),
    [],
  )

  const chooseInstallation = async (installationId: number) => {
    if (!choice) return
    setBusy(true)
    setError(null)
    const result = await github.chooseInstallation(choice.token, installationId)
    setBusy(false)
    if (!result.success) {
      setError(result.error)
      return
    }
    setChoice(null)
    showSuccessToast('GitHub account connected.')
  }

  // Accounts already linked here are not offered again.
  const linkable = (choice?.options ?? []).filter(
    option => !accounts.some(account => account.installationId === option.id),
  )

  return (
    <SettingsCard
      iconNode={<GithubLogo />}
      title="GitHub"
      className={className}
    >
      {canManage && (
        <Suspense fallback={null}>
          <InstallationChoiceFromUrl onChoice={onChoice} />
        </Suspense>
      )}
      {error && <ErrorBanner variant="flush">{error}</ErrorBanner>}

      {canManage && choice ? (
        <div className="space-y-3 px-5 py-4">
          <p className="text-xs leading-5 text-muted">
            Your GitHub account can use the OnTask app on more than one account.
            Which one should this workspace track?
          </p>
          {linkable.length > 0 ? (
            <div className="space-y-1.5">
              {linkable.map(option => (
                <button
                  key={option.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void chooseInstallation(option.id)}
                  className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-left text-xs font-semibold text-ink transition hover:border-[var(--ws-accent,#375b4b)] disabled:opacity-50"
                >
                  <GithubLogo className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {option.account ?? `Installation ${option.id}`}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs leading-5 text-muted">
              Every account you can pick is already connected here.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a href={github.installUrl} className={LINK_CLASS}>
              Install on another account
            </a>
            <button
              type="button"
              onClick={() => setChoice(null)}
              className={QUIET_LINK_CLASS}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : !github.ready ? (
        <div className="space-y-3 px-5 py-4">
          <Skeleton className="h-3.5 w-2/3" />
          <Skeleton className="h-3.5 w-1/2" />
        </div>
      ) : accounts.length === 0 ? (
        <div className="space-y-3 px-5 py-4">
          <p className="text-xs leading-5 text-muted">
            Connect your GitHub repository to track Development Tasks. OnTask
            only reads branches and Pull Requests — it never creates or changes
            code.
          </p>
          {canManage ? (
            <a
              href={github.connectUrl}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--ws-accent,#375b4b)] px-3.5 py-2.5 text-xs font-semibold text-on-accent shadow-sm transition hover:opacity-90"
            >
              <GithubLogo className="h-4 w-4 brightness-0 invert" /> Connect
              GitHub
            </a>
          ) : (
            <p className="text-[10px] text-muted">
              The Owner or an Admin can connect GitHub.
            </p>
          )}
        </div>
      ) : (
        <>
          {accounts.map((account, index) => (
            <AccountSection
              key={account.installationId}
              account={account}
              github={github}
              canManage={canManage}
              first={index === 0}
            />
          ))}
          {canManage && (
            <div className="border-t border-line/70 px-5 py-4">
              <a href={github.connectUrl} className={LINK_CLASS}>
                <Plus size={12} /> Connect another GitHub account
              </a>
            </div>
          )}
        </>
      )}
    </SettingsCard>
  )
}
