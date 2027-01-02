import { Fragment, ReactNode } from 'react'
import {
  Bell,
  BellRing,
  Blocks,
  CalendarClock,
  CalendarRange,
  CircleHelp,
  FileText,
  GitBranch,
  Plug,
  Settings2,
  ShieldCheck,
  Sparkles,
  SlidersHorizontal,
  Timer,
  UserPlus,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { PreferenceToggle } from '@/components/ui/PreferenceToggle'
import { Skeleton } from '@/components/ui/Skeleton'
import { formatTimeOfDay } from '@/lib/dailyReportWindow'
import { getWorkspaceTheme } from '@/lib/workspaceThemes'
import { PERSONAL_WORKSPACE_NAME } from '@/lib/workspaces'
import { WorkspacePatch } from '@/lib/workspaces'
import { Workspace } from '@/types/workspace'
import { SlackIntegrationCard } from '@/components/settings/SlackIntegrationCard'
import { AppearanceControl } from '@/components/appearance/AppearanceControl'
import { SettingsCard } from '@/components/settings/SettingsCard'
import {
  GithubIntegrationCard,
  GithubIntegrationOffCard,
} from '@/components/settings/GithubIntegrationCard'

export type WorkspaceSettingsTab =
  | 'workspace-settings'
  | 'team-settings'
  | 'reports-settings'
  | 'modules-settings'
  | 'events-settings'
  | 'integrations-settings'
  | 'notifications-settings'
  | 'preferences-settings'
  | 'guidance-settings'

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(112px,0.8fr)_minmax(0,1fr)] items-center gap-4 px-5 py-3.5">
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className="min-w-0 truncate text-right text-xs font-bold text-ink">
        {value}
      </p>
    </div>
  )
}

function DetailBlock({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid gap-2 px-5 py-4 sm:grid-cols-[minmax(112px,0.28fr)_minmax(0,1fr)] sm:gap-4">
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className="min-w-0 whitespace-pre-wrap break-words text-xs font-semibold leading-5 text-ink sm:text-right">
        {value}
      </p>
    </div>
  )
}

// The one Settings page for every workspace, personal or shared. Two things
// live here, and where each is saved is different:
//
//  - Workspace details (name, timezone, Daily Report time, accent): a property
//    of the workspace, stored on its row and shared by everyone in it. Only
//    the Owner and Admins can edit them (`canManage`); everyone else sees them
//    read-only.
//  - Your preferences (appearance, completion sound): a property of the
//    person on this device, kept in localStorage. Available to every member.
//
// Plus "Help & guidance", which replays this workspace's onboarding tour.
//
// The Daily Report switch is a property of the workspace too (Owner and Admins
// only), but it is a plain on/off with an immediate effect, so it has its own
// card and saves on the spot rather than going through the Edit dialog.
//
// A personal workspace keeps its fixed name and has no description.
export function WorkspaceSettingsSection({
  ready,
  error,
  workspace,
  isPersonal = false,
  canManage,
  preferences,
  dailyReports,
  ai,
  modules,
  events,
  google,
  notifications,
  labels,
  trash,
  leaveOrDelete,
  teamAccess,
  guidance,
  activeTab = 'workspace-settings',
  onTabChange,
  onEdit,
}: {
  ready: boolean
  error?: string | null
  workspace: Workspace | null
  isPersonal?: boolean
  // Whether to offer editing the workspace itself (Owner and Admins).
  canManage: boolean
  preferences: {
    ready: boolean
    soundEnabled: boolean
    onSoundEnabledChange: (enabled: boolean) => void
  }
  // Replaying this workspace's onboarding tour. `label` names it ("Personal
  // Workspace tour"); omit `guidance` to leave the card out. `onDevelopmentTour`
  // adds the Development tour (shared workspaces only).
  guidance?: {
    label: string
    onReplay: () => void
    onDevelopmentTour?: () => void
  }
  // Turning the Daily Report on or off; omit to leave the card out.
  dailyReports?: { saving: boolean; onChange: (enabled: boolean) => void }
  // The Weekly Report and "AI features", beside it. Each is left out while the
  // workspace has no such setting (its migration is not applied).
  ai?: { saving: boolean; onChange: (patch: WorkspacePatch) => void }
  // Switching optional modules (Development) on or off; shared workspaces
  // only. Omit to leave the card out.
  modules?: {
    saving: boolean
    onDevelopmentChange: (enabled: boolean) => void
  }
  // The workspace's Events switches (Owner and Admins); shared workspaces only.
  // Omit to leave the tab out.
  events?: { saving: boolean; onChange: (patch: WorkspacePatch) => void }
  // The signed-in user's own Google account (a user setting, the same in every
  // workspace). Omit where OnTask is not set up for Google.
  google?: ReactNode
  // The signed-in user's own notification preferences (a user setting, the
  // same in every workspace). Omit to leave the tab out.
  notifications?: ReactNode
  // The workspace's task labels, shown under its details.
  labels?: ReactNode
  // What was deleted lately.
  trash?: ReactNode
  // Leaving or deleting the workspace, last on the same tab.
  leaveOrDelete?: ReactNode
  // What Members may do, and handing the workspace over; shared workspaces
  // only. Omit to leave the tab out (the database has no roles yet).
  teamAccess?: ReactNode
  activeTab?: WorkspaceSettingsTab
  onTabChange?: (tab: WorkspaceSettingsTab) => void
  onEdit: () => void
}) {
  const theme = getWorkspaceTheme(workspace?.accent)
  const tabs: {
    id: WorkspaceSettingsTab
    label: string
    icon: typeof Settings2
    visible: boolean
    // Given on the first of each group: what the group is about.
    group: 'Workspace' | 'Team' | 'You'
  }[] = [
    {
      id: 'workspace-settings',
      label: 'General',
      icon: Settings2,
      visible: true,
      group: 'Workspace',
    },
    {
      id: 'reports-settings',
      label: 'Reports & AI',
      icon: Sparkles,
      visible: Boolean(dailyReports && workspace),
      group: 'Workspace',
    },
    {
      id: 'modules-settings',
      label: 'Modules',
      icon: Blocks,
      visible: Boolean(modules && !isPersonal && workspace),
      group: 'Workspace',
    },
    {
      id: 'events-settings',
      label: 'Events',
      icon: CalendarClock,
      visible: Boolean(events && !isPersonal && workspace),
      group: 'Workspace',
    },
    {
      id: 'integrations-settings',
      label: 'Integrations',
      icon: Plug,
      visible: Boolean(workspace && (!isPersonal || google)),
      group: 'Workspace',
    },
    {
      id: 'team-settings',
      label: 'Team access',
      icon: ShieldCheck,
      visible: Boolean(teamAccess),
      group: 'Team',
    },
    {
      id: 'notifications-settings',
      label: 'Notifications',
      icon: Bell,
      visible: Boolean(notifications),
      group: 'You',
    },
    {
      id: 'preferences-settings',
      label: 'Preferences',
      icon: SlidersHorizontal,
      visible: true,
      group: 'You',
    },
    {
      id: 'guidance-settings',
      label: 'Guidance',
      icon: CircleHelp,
      visible: Boolean(guidance),
      group: 'You',
    },
  ]
  const visibleTabs = tabs.filter(tab => tab.visible)
  const selectedTab = visibleTabs.some(tab => tab.id === activeTab)
    ? activeTab
    : 'workspace-settings'

  return (
    <div className="grid items-start gap-6 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-10">
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex gap-1 max-md:-mx-4 max-md:overflow-x-auto max-md:px-4 md:sticky md:top-24 md:flex-col"
      >
        {visibleTabs.map((tab, index) => {
          const Icon = tab.icon
          const selected = selectedTab === tab.id
          return (
            <Fragment key={tab.id}>
              {tab.group !== visibleTabs[index - 1]?.group && (
                <p
                  role="presentation"
                  className={`px-3 pb-1 text-xs text-muted max-md:hidden ${index > 0 ? 'pt-4' : ''}`}
                >
                  {tab.group}
                </p>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onTabChange?.(tab.id)}
                className={`flex min-h-9 shrink-0 items-center gap-2.5 rounded-lg px-3 text-left text-sm font-semibold transition max-sm:min-h-11 ${
                  selected
                    ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
                    : 'text-muted hover:bg-slate-100 hover:text-ink'
                }`}
              >
                <Icon size={15} aria-hidden />
                {tab.label}
              </button>
            </Fragment>
          )
        })}
      </div>

      <div className="min-w-0 max-w-3xl space-y-5">
        {selectedTab === 'workspace-settings' && (
          <SettingsCard
            icon={Settings2}
            title={
              isPersonal ? 'Personal Workspace settings' : 'Workspace details'
            }
            action={
              canManage && (
                <Button variant="secondary" onClick={onEdit} disabled={!ready}>
                  Edit
                </Button>
              )
            }
          >
            {error && <ErrorBanner variant="flush">{error}</ErrorBanner>}
            {!ready || !workspace ? (
              <div className="space-y-4 px-5 py-4">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3.5 w-1/2" />
                <Skeleton className="h-3.5 w-1/3" />
              </div>
            ) : (
              <div className="divide-y divide-line/70">
                <DetailRow
                  label="Name"
                  value={isPersonal ? PERSONAL_WORKSPACE_NAME : workspace.name}
                />
                {!isPersonal && (
                  <DetailBlock
                    label="Description"
                    value={workspace.description || 'No description yet.'}
                  />
                )}
                <DetailRow label="Timezone" value={workspace.timezone} />
                <DetailRow
                  label="Daily Report time"
                  value={formatTimeOfDay(workspace.reportTime ?? '12:00:00')}
                />
                <DetailRow
                  label="Accent theme"
                  value={
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden
                        style={{ backgroundColor: theme.strong }}
                        className="h-3 w-3 rounded-full"
                      />
                      {theme.label}
                    </span>
                  }
                />
              </div>
            )}
          </SettingsCard>
        )}
        {selectedTab === 'workspace-settings' && labels && (
          <div className="mt-6">{labels}</div>
        )}
        {selectedTab === 'workspace-settings' && trash && (
          <div className="mt-6">{trash}</div>
        )}
        {selectedTab === 'workspace-settings' && leaveOrDelete}

        {selectedTab === 'team-settings' && teamAccess}

        {selectedTab === 'reports-settings' && dailyReports && workspace && (
          <SettingsCard icon={FileText} title="Reports">
            <div className="space-y-3 px-5 py-4">
              <PreferenceToggle
                icon={FileText}
                title="AI Daily Report"
                description={`${
                  isPersonal
                    ? 'A short written summary of your work,'
                    : 'A short written summary of what the workspace got done,'
                } generated each day at ${formatTimeOfDay(workspace.reportTime ?? '12:00:00')}.`}
                checked={workspace.dailyReportsEnabled}
                disabled={!ready || !canManage || dailyReports.saving}
                onChange={dailyReports.onChange}
              />
              <p className="text-tiny leading-4 text-muted">
                {!canManage
                  ? 'The Owner or an Admin can change this.'
                  : workspace.dailyReportsEnabled
                    ? 'Turning this off hides the Daily Report and stops new reports. Reports already written are kept.'
                    : 'Turn this on to start receiving a Daily Report. Reports already written are kept, and nothing is written for the time it was off.'}
              </p>
              {ai && workspace.weeklyReportEnabled != null && (
                <PreferenceToggle
                  icon={CalendarRange}
                  title="Weekly Report"
                  description={`On Monday at 9:00 AM: how the week before went, what is late or stuck, and what comes next. ${
                    isPersonal ? 'You get' : 'Every member gets'
                  } a notification.`}
                  checked={workspace.weeklyReportEnabled}
                  disabled={!ready || !canManage || ai.saving}
                  onChange={weeklyReportEnabled =>
                    ai.onChange({ weeklyReportEnabled })
                  }
                />
              )}
            </div>
          </SettingsCard>
        )}
        {selectedTab === 'reports-settings' &&
          ai &&
          workspace?.aiEnabled != null && (
            <SettingsCard icon={Sparkles} title="AI">
              <div className="space-y-3 px-5 py-4">
                <PreferenceToggle
                  icon={Sparkles}
                  title="AI features"
                  description="Written summaries, Ask OnTask, suggested tasks and drafted project updates. What they are about is sent to the AI service to be put into words; nothing is changed or posted by itself."
                  checked={workspace.aiEnabled}
                  disabled={!ready || !canManage || ai.saving}
                  onChange={aiEnabled => ai.onChange({ aiEnabled })}
                />
                <p className="text-tiny leading-4 text-muted">
                  {!canManage
                    ? 'The Owner or an Admin can change this.'
                    : workspace.aiEnabled
                      ? 'With this off, summaries are made of fixed sentences and the rest is gone. The Daily Report has its own switch.'
                      : 'Nothing but the Daily Report, if it is on, is sent to the AI service.'}
                </p>
              </div>
            </SettingsCard>
          )}

        {selectedTab === 'modules-settings' &&
          modules &&
          !isPersonal &&
          workspace && (
            <SettingsCard icon={Blocks} title="Modules">
              <div className="space-y-3 px-5 py-4">
                <PreferenceToggle
                  icon={GitBranch}
                  title="Development"
                  description="Development Tasks with generated branch names, tracked automatically through GitHub branches and Pull Requests."
                  checked={workspace.developmentEnabled}
                  disabled={!ready || !canManage || modules.saving}
                  onChange={modules.onDevelopmentChange}
                />
                <p className="text-tiny leading-4 text-muted">
                  {!canManage
                    ? 'The Owner or an Admin can change this.'
                    : workspace.developmentEnabled
                      ? 'Turning this off hides Development from the workspace. Development Tasks and their tracking are kept, and come back when it is turned on again.'
                      : 'Tasks, Goals, Resources, Activity and Notifications are always on.'}
                </p>
              </div>
            </SettingsCard>
          )}

        {selectedTab === 'events-settings' &&
          events &&
          !isPersonal &&
          workspace && (
            <SettingsCard icon={CalendarClock} title="Events">
              <div className="space-y-3 px-5 py-4">
                <PreferenceToggle
                  icon={CalendarClock}
                  title="Enable Events"
                  description="Workspace and personal events with reminders, on their own Events page."
                  checked={workspace.eventsEnabled}
                  disabled={!ready || !canManage || events.saving}
                  onChange={enabled =>
                    events.onChange({ eventsEnabled: enabled })
                  }
                />
                {workspace.eventsEnabled && (
                  <>
                    <PreferenceToggle
                      icon={Sparkles}
                      title="Show upcoming event on Overview"
                      description="The next workspace event each member is part of, at the top of the Overview."
                      checked={workspace.eventsOverviewEnabled}
                      disabled={!ready || !canManage || events.saving}
                      onChange={enabled =>
                        events.onChange({ eventsOverviewEnabled: enabled })
                      }
                    />
                    {workspace.eventsOverviewEnabled && (
                      <PreferenceToggle
                        icon={Timer}
                        title="Countdown"
                        description="A live days / hours / minutes / seconds countdown on that card."
                        checked={workspace.eventsCountdownEnabled}
                        disabled={!ready || !canManage || events.saving}
                        onChange={enabled =>
                          events.onChange({ eventsCountdownEnabled: enabled })
                        }
                      />
                    )}
                    <PreferenceToggle
                      icon={BellRing}
                      title="Event notifications"
                      description="Reminders, changes and cancellations for workspace events. Each member can still turn their own off."
                      checked={workspace.eventsNotificationsEnabled}
                      disabled={!ready || !canManage || events.saving}
                      onChange={enabled =>
                        events.onChange({ eventsNotificationsEnabled: enabled })
                      }
                    />
                    {/* On the Team access tab, with what else Members may do,
                      wherever there is one. */}
                    {!teamAccess && (
                      <PreferenceToggle
                        icon={UserPlus}
                        title="Members can create workspace events"
                        description="Off: only the Owner can create and manage workspace events. Personal events are always allowed."
                        checked={workspace.eventsMembersCanCreate}
                        disabled={!ready || !canManage || events.saving}
                        onChange={enabled =>
                          events.onChange({ eventsMembersCanCreate: enabled })
                        }
                      />
                    )}
                  </>
                )}
                <p className="text-tiny leading-4 text-muted">
                  {!canManage
                    ? 'The Owner or an Admin can change this.'
                    : workspace.eventsEnabled
                      ? 'Turning Events off hides the page and stops every reminder here. Events are kept and come back when it is turned on again.'
                      : 'Events are kept while this is off; nobody is reminded about them.'}
                </p>
              </div>
            </SettingsCard>
          )}

        {selectedTab === 'notifications-settings' && notifications}

        {selectedTab === 'integrations-settings' && google}
        {selectedTab === 'integrations-settings' &&
          !isPersonal &&
          workspace && (
            <div className="grid gap-5 lg:grid-cols-2">
              {workspace.developmentEnabled ? (
                <GithubIntegrationCard
                  // Keyed by workspace: nothing it loaded for one workspace (a
                  // repository list, a pending account choice) carries into another.
                  key={workspace.id}
                  workspaceId={workspace.id}
                  canManage={canManage}
                />
              ) : (
                <GithubIntegrationOffCard
                  canManage={canManage}
                  onOpenModules={
                    onTabChange &&
                    visibleTabs.some(t => t.id === 'modules-settings')
                      ? () => onTabChange('modules-settings')
                      : undefined
                  }
                />
              )}

              <SlackIntegrationCard
                workspaceId={workspace.id}
                canManage={canManage}
              />
            </div>
          )}

        {selectedTab === 'preferences-settings' && (
          <SettingsCard icon={SlidersHorizontal} title="Your preferences">
            <div className="space-y-3 px-5 py-4">
              <AppearanceControl />
              <PreferenceToggle
                icon={Bell}
                title="Completion sound"
                description="Play a short sound when a task reaches its target."
                checked={preferences.soundEnabled}
                disabled={!preferences.ready}
                onChange={preferences.onSoundEnabledChange}
              />
              <p className="text-tiny text-muted">
                Preferences are saved on this device.
              </p>
            </div>
          </SettingsCard>
        )}

        {selectedTab === 'guidance-settings' && guidance && (
          <SettingsCard icon={CircleHelp} title="Help & guidance">
            <div className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs leading-5 text-muted">
                Take a quick look around this workspace again.
              </p>
              <Button
                variant="secondary"
                onClick={guidance.onReplay}
                disabled={!ready}
                className="shrink-0"
              >
                Replay {guidance.label}
              </Button>
            </div>
            {guidance.onDevelopmentTour && (
              <div className="flex flex-col gap-4 border-t border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <GitBranch
                    size={15}
                    className="mt-0.5 shrink-0 text-[var(--ws-accent,#375b4b)]"
                  />
                  <div>
                    <p className="text-xs font-bold text-ink">
                      Development Section guide
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">
                      See how a task follows its branch and Pull Request from
                      Queued to Completed, with sample data.
                    </p>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  onClick={guidance.onDevelopmentTour}
                  disabled={!ready}
                  className="shrink-0"
                >
                  Start Development tour
                </Button>
              </div>
            )}
          </SettingsCard>
        )}
      </div>
    </div>
  )
}
