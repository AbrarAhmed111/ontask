'use client'

import {
  ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useTransition,
} from 'react'
import { Link } from '@/components/navigation/Link'
import {
  usePathname,
  useRouter,
  useSelectedLayoutSegments,
} from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useAuthGuard } from '@/hooks/useAuthGuard'
import { useWorkspace } from '@/hooks/useWorkspace'
import { useWorkspaceInvitations } from '@/hooks/useWorkspaceInvitations'
import { useWorkspacePresence } from '@/hooks/useWorkspacePresence'
import { useWorkSessions } from '@/hooks/useWorkSessions'
import { useWorkspaceActiveTasks } from '@/hooks/useWorkspaceActiveTasks'
import { usePersonalWelcome } from '@/hooks/usePersonalWelcome'
import { useWorkspaceSlack } from '@/hooks/useWorkspaceSlack'
import { InviteMemberModal } from '@/components/workspaces/InviteMemberModal'
import { AskProvider } from '@/components/ai/AskProvider'
import { ChatProvider } from '@/components/messages/ChatContext'
import { ChatLauncher } from '@/components/messages/ChatLauncher'
import { PersonalWelcomeModal } from '@/components/workspaces/PersonalWelcomeModal'
import { GuestWorkPrompt } from '@/components/auth/GuestWorkPrompt'
import { ProfileProvider } from '@/components/profile/ProfileContext'
import { SlackToastFromUrl } from '@/components/workspaces/SlackToastFromUrl'
import { TourProvider } from '@/components/tour/TourProvider'
import { WorkspaceSkeleton } from '@/components/workspaces/WorkspaceSkeleton'
import { WorkspaceShell } from '@/components/workspaces/WorkspaceShell'
import { WorkspaceThemeScope } from '@/components/workspaces/WorkspaceThemeScope'
import { WorkspaceLiveCommentary } from '@/components/workspaces/WorkspaceLiveCommentary'
import {
  WorkspaceDetailContext,
  WorkspaceDetailContextValue,
} from '@/components/workspaces/WorkspaceDetailContext'
import {
  SectionPage,
  hasPage,
  loadPages,
} from '@/components/workspaces/sectionPages'
import type { AuthUser } from '@/hooks/useAuth'
import { checkVersion } from '@/lib/navigation/checkVersion'
import {
  openWithin,
  startsAtTop,
  workspaceIsOpen,
} from '@/lib/navigation/withinWorkspace'
import { isOffline } from '@/lib/offline/connection'
import { Can, isAdminRole, whatIMay } from '@/lib/access'
import { useAppSelector } from '@/lib/redux/hooks'
import {
  CachedWorkspaceIdentity,
  selectCachedWorkspaceIdentity,
} from '@/lib/redux/workspaceCacheSlice'
import { saveTourOutcome } from '@/lib/tour/progress'
import { showErrorToast } from '@/lib/toast'
import type { TourId, TourOutcome } from '@/lib/tour/types'
import { PERSONAL_WORKSPACE_SLUG } from '@/lib/workspaces'
import type { WorkspaceMember } from '@/types/workspace'
import type { WorkspaceSection } from '@/lib/workspaceSections'

// Every section route besides the overview.
const SECTION_ROUTES: Exclude<WorkspaceSection, 'overview'>[] = [
  'today',
  'my-work',
  'tasks',
  'projects',
  'messages',
  'daily-updates',
  'reports',
  'events',
  'ideas',
  'members',
  'settings',
  'more',
]

// The pages only one kind of workspace has. Asking the other kind for one lands
// on its overview.
const SHARED_ONLY: WorkspaceSection[] = [
  'members',
  'daily-updates',
  'projects',
  'messages',
]
const NOBODY: WorkspaceMember[] = []
const PERSONAL_ONLY: WorkspaceSection[] = ['today', 'my-work']

// The section of /workspaces/<slug>/<section>, or the overview for
// /workspaces/<slug> -- derived from the URL (instead of component state) so the
// sidebar, the URL bar, and a page refresh all agree on which page is open.
// Read from its place in the path: a workspace's own slug can be "tasks".
export function sectionFromPathname(pathname: string): WorkspaceSection {
  const segment = pathname.split('/')[3]
  return SECTION_ROUTES.find(section => section === segment) ?? 'overview'
}

export function WorkspaceLayoutClient({
  workspaceSlug,
  initialIdentity,
  children,
}: {
  workspaceSlug: string
  // The workspace's identity as the server read it for this request (see
  // app/workspaces/[workspaceSlug]/layout.tsx), if it could.
  initialIdentity?: CachedWorkspaceIdentity
  children: ReactNode
}) {
  const { user, ready: authReady, handleLogout } = useAuthGuard()

  if (!authReady || !user) {
    return <WorkspaceSkeleton />
  }

  return (
    <WorkspaceLayout
      workspaceSlug={workspaceSlug}
      initialIdentity={initialIdentity}
      user={user}
      onLogout={handleLogout}
    >
      {children}
    </WorkspaceLayout>
  )
}

// Exported for tests only -- the app renders it through WorkspaceLayoutClient,
// which is what waits for the signed-in user.
export function WorkspaceLayout({
  workspaceSlug,
  initialIdentity,
  user,
  onLogout,
  children,
}: {
  workspaceSlug: string
  initialIdentity?: CachedWorkspaceIdentity
  user: AuthUser
  onLogout: () => void
  children: ReactNode
}) {
  const router = useRouter()
  const isPhone = useIsPhone()
  const pathname = usePathname()
  const section = sectionFromPathname(pathname)
  const {
    workspace,
    members,
    role,
    ready,
    error,
    syncError,
    updateWorkspace,
    removeMember,
    updateMemberAvailability,
    updateJobTitle,
    updateMyName,
    updateMyPhoto,
    setMemberAccess,
    setMemberPermissions,
    transferOwnership,
  } = useWorkspace(workspaceSlug, user)
  // A failed refresh leaves the last copy on screen (it never replaces the page,
  // unlike `error`); say so once, so an out-of-date view isn't mistaken for a
  // current one.
  useEffect(() => {
    if (syncError) showErrorToast(syncError)
  }, [syncError])
  // The real workspace uuid, once resolved -- every downstream hook below
  // (and everything handed down via context) keys off this, never the URL
  // slug, since that's what workspace_id FKs and realtime filters expect.
  const workspaceId = workspace?.id ?? ''
  // What to paint the workspace's name, timezone AND accent from before its row
  // has loaded (that needs a network round trip), so the first paint already
  // has the real ones instead of the default followed by a switch. Two sources,
  // in order of trust:
  //   1. what the server read for this very request (initialIdentity) -- always
  //      current, and there even on a browser that has never opened the
  //      workspace;
  //   2. the localStorage cache of an earlier visit -- instant, but empty on a
  //      new browser and stale if the accent was changed from another device,
  //      so it only fills in when the server couldn't read the workspace.
  // A personal workspace is found in the cache by who is signed in rather than
  // by its URL alias (see selectCachedWorkspaceIdentity), so it never paints
  // another account's.
  const localIdentity = useAppSelector(state =>
    selectCachedWorkspaceIdentity(state.workspaceCache, {
      workspaceId,
      workspaceSlug: workspace?.slug ?? workspaceSlug,
      userId: user.id,
    }),
  )
  const paintIdentity = initialIdentity ?? localIdentity
  // Known from the URL alone before the workspace row has loaded, so the
  // shell can render the personal header (and skip collaboration-only work)
  // from the very first paint.
  const isPersonal = workspace
    ? workspace.type === 'personal'
    : workspaceSlug === PERSONAL_WORKSPACE_SLUG
  // In a Personal Workspace there is nobody to ask.
  const me = members.find(member => member.userId === user.id)
  const can = useMemo<Can>(
    () => (isPersonal ? () => true : whatIMay(workspace, me, role)),
    [isPersonal, workspace, me, role],
  )
  // A personal workspace has no invitations and only ever one member (you),
  // so its invitation list and presence channel are never even opened.
  const collaborationWorkspaceId = isPersonal ? '' : workspaceId
  const {
    invitations,
    clientInvitations,
    ready: invitationsReady,
    inviteByEmail,
    cancelInvitation,
    deleteInvitation,
  } = useWorkspaceInvitations(collaborationWorkspaceId, user)
  const onlineUserIds = useWorkspacePresence(collaborationWorkspaceId, user)
  const workSessions = useWorkSessions(collaborationWorkspaceId, user)
  const activeTasksByUserId = useWorkspaceActiveTasks(
    collaborationWorkspaceId,
    user,
  )
  const [inviting, setInviting] = useState(false)
  const welcome = usePersonalWelcome({ user, workspace, updateWorkspace })
  const slack = useWorkspaceSlack(workspaceId, user, isPersonal)

  // Skipping or finishing a tour is remembered per user and workspace so it
  // doesn't come back on its own. The tour is already gone from the screen by
  // now, so a failed save is only logged -- worst case it is offered again.
  const userId = user.id
  const recordTourOutcome = useCallback(
    (tourId: TourId, outcome: TourOutcome) => {
      if (!workspaceId) return
      saveTourOutcome(userId, workspaceId, tourId, outcome).catch(error =>
        console.error('Could not save tour progress:', error),
      )
    },
    [userId, workspaceId],
  )

  // A personal workspace has exactly one URL. Reaching it through its stored
  // slug (an old link, a notification) or through a page only a shared
  // workspace has lands back on the canonical page. A shared workspace has no
  // Today or My Work either: those are in the Personal Workspace.
  useEffect(() => {
    if (!workspace) return
    if (workspace.type !== 'personal') {
      if (PERSONAL_ONLY.includes(section))
        router.replace(`/workspaces/${workspace.slug}`)
      return
    }
    if (
      workspaceSlug !== PERSONAL_WORKSPACE_SLUG ||
      SHARED_ONLY.includes(section)
    )
      router.replace(`/workspaces/${PERSONAL_WORKSPACE_SLUG}`)
  }, [workspace, workspaceSlug, section, router])

  // The section a click asked for, shown at once while its route loads, so the
  // rail never looks like it ignored the click. Cleared when the URL arrives.
  const [pendingSection, setPendingSection] = useState<WorkspaceSection | null>(
    null,
  )
  const [, startNavigation] = useTransition()
  useEffect(() => {
    setPendingSection(null)
  }, [pathname])

  // The pages of this workspace open here in the browser, without a request.
  // Their files are loaded ahead, again on coming back to the app, which may
  // stay open for days.
  const missing = isPersonal ? SHARED_ONLY : PERSONAL_ONLY
  const loaded = Boolean(workspace)
  useEffect(() => {
    if (!loaded) return
    const closed = workspaceIsOpen({
      base: `/workspaces/${workspaceSlug}`,
      has: page => hasPage(page, missing),
    })
    const warm = () => {
      if (document.visibilityState === 'hidden' || isOffline()) return
      loadPages(missing)
      router.prefetch('/workspaces')
      void checkVersion()
    }
    warm()
    document.addEventListener('visibilitychange', warm)
    window.addEventListener('online', warm)
    return () => {
      closed()
      document.removeEventListener('visibilitychange', warm)
      window.removeEventListener('online', warm)
    }
  }, [loaded, workspaceSlug, missing, router])
  useEffect(() => void checkVersion(), [pathname])
  useLayoutEffect(() => {
    if (startsAtTop()) window.scrollTo(0, 0)
  }, [pathname])

  // What the router loaded is `children`. It stays at that page when another is
  // opened here. Decided once per address, so that a page is not built anew
  // while it is open.
  const page = pathname.split('/').slice(3).filter(Boolean).join('/')
  const routed = useSelectedLayoutSegments().join('/') === page
  const [shown, setShown] = useState({ pathname, routed })
  const current = shown.pathname === pathname ? shown : { pathname, routed }
  if (current !== shown) setShown(current)

  if (ready && (error || !workspace)) {
    return (
      <main className="min-h-screen bg-paper">
        <div className="mx-auto flex min-h-screen w-[min(560px,calc(100%-32px))] flex-col items-center justify-center text-center">
          <div className="rounded-2xl border border-coral/20 bg-coral/5 p-6">
            <p className="text-sm font-semibold text-coral">
              {error || 'Workspace not found.'}
            </p>
            <Link
              href="/workspaces"
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-forest hover:text-coral"
            >
              <ArrowLeft size={14} /> Back to Workspaces
            </Link>
          </div>
        </div>
      </main>
    )
  }

  const isOwner = role === 'owner'

  const handleSectionChange = (next: WorkspaceSection) => {
    if (next === section) {
      setPendingSection(null)
      return
    }
    const base = `/workspaces/${workspaceSlug}`
    setPendingSection(next)
    const href = next === 'overview' ? base : `${base}/${next}`
    if (!openWithin(href)) startNavigation(() => router.push(href))
  }

  const contextValue: WorkspaceDetailContextValue = {
    workspaceId,
    user,
    workspace,
    members,
    role,
    isOwner,
    isAdmin: isAdminRole(role),
    can,
    isPersonal,
    ready,
    error,
    updateWorkspace,
    removeMember,
    updateMemberAvailability,
    updateJobTitle,
    updateMyName,
    updateMyPhoto,
    setMemberAccess,
    setMemberPermissions,
    transferOwnership,
    onlineUserIds,
    workSessionsByUserId: workSessions.byUserId,
    activeTasksByUserId,
    startWork: workSessions.startWork,
    takeBreak: workSessions.takeBreak,
    resumeWork: workSessions.resumeWork,
    endWork: workSessions.endWork,
    invitations,
    clientInvitations,
    invitationsReady,
    inviteByEmail,
    cancelInvitation,
    deleteInvitation,
    openInvite: () => setInviting(true),
    onLogout,
    slackStatus: slack.slackStatus,
    slackLoading: slack.slackLoading,
    slackError: slack.slackError,
    slackChannels: slack.channels,
    slackChannelsLoading: slack.loadingChannels,
    refetchSlackStatus: slack.refetchSlackStatus,
    refetchSlackChannels: slack.refetchChannels,
    updateSlackStatus: slack.updateSlackStatus,
    saveSlackSettings: slack.saveSlackSettings,
    disconnectSlack: slack.disconnectSlack,
  }

  return (
    <WorkspaceDetailContext.Provider value={contextValue}>
      {/* The live workspace's accent, else the remembered one. It wraps the
          shell and every dialog below so they all inherit the same accent. */}
      <WorkspaceThemeScope accent={workspace?.accent ?? paintIdentity?.accent}>
        {/* The first-visit welcome comes first: the personal tour opens once
            it has been shown and dismissed, not while it is still being
            decided. */}
        <TourProvider
          paused={isPersonal && (!welcome.checked || welcome.open)}
          onOutcome={recordTourOutcome}
        >
          <ProfileProvider members={isPersonal ? NOBODY : members}>
            <ChatProvider
              workspaceId={collaborationWorkspaceId}
              userId={user.id}
              userName={me?.fullName || me?.email || ''}
              inboxPath={`/workspaces/${workspaceSlug}/messages`}
            >
              <AskProvider>
                <WorkspaceShell
                  workspaceId={workspaceId}
                  workspace={workspace}
                  paintIdentity={paintIdentity}
                  members={members}
                  role={role}
                  ready={ready}
                  user={user}
                  onlineUserIds={onlineUserIds}
                  workSessionsByUserId={workSessions.byUserId}
                  activeTasksByUserId={activeTasksByUserId}
                  startWork={workSessions.startWork}
                  takeBreak={workSessions.takeBreak}
                  resumeWork={workSessions.resumeWork}
                  endWork={workSessions.endWork}
                  section={section}
                  pendingSection={pendingSection}
                  onSectionChange={handleSectionChange}
                  isPersonal={isPersonal}
                  onInvite={
                    can('invite_members') && !isPersonal
                      ? () => setInviting(true)
                      : undefined
                  }
                  onLogout={onLogout}
                >
                  {current.routed ? children : <SectionPage page={page} />}
                </WorkspaceShell>
                {/* On a phone the Inbox is a tab. */}
                {!isPersonal && ready && !isPhone && <ChatLauncher />}
              </AskProvider>
            </ChatProvider>

            {!isPersonal && ready && <WorkspaceLiveCommentary />}
          </ProfileProvider>

          {inviting && !isPersonal && (
            <InviteMemberModal
              canInviteAdmins={isOwner && Boolean(workspace?.memberPermissions)}
              onInvite={inviteByEmail}
              onClose={() => setInviting(false)}
            />
          )}
          {isPersonal && welcome.open && (
            <PersonalWelcomeModal onClose={welcome.close} />
          )}
          {isPersonal && ready && (
            <GuestWorkPrompt suppressed={!welcome.checked || welcome.open} />
          )}
          <Suspense fallback={null}>
            <SlackToastFromUrl onSlackConnected={slack.refetchSlackStatus} />
          </Suspense>
        </TourProvider>
      </WorkspaceThemeScope>
    </WorkspaceDetailContext.Provider>
  )
}
