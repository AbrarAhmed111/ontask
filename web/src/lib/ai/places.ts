import type { WorkspaceSettingsTab } from '@/components/workspaces/WorkspaceSettingsSection'
import type { WorkspaceSection } from '@/lib/workspaceSections'

// The places of OnTask that Ask OnTask can send somebody to. The assistant names
// one by a reference (lib/ai/references.ts), and the page makes a button of it,
// so it can never make up an address.

type Where = { section: WorkspaceSection; tab?: WorkspaceSettingsTab }

const settings = (tab: WorkspaceSettingsTab): Where => ({
  section: 'settings',
  tab,
})

export const PLACES = {
  overview: { name: 'Overview', section: 'overview' },
  today: { name: 'Today', section: 'today' },
  'my-tasks': { name: 'All my tasks', section: 'my-work' },
  tasks: { name: 'Tasks', section: 'tasks' },
  projects: { name: 'Projects', section: 'projects' },
  inbox: { name: 'Inbox', section: 'messages' },
  'daily-updates': { name: 'Daily Updates', section: 'daily-updates' },
  reports: { name: 'Reports', section: 'reports' },
  events: { name: 'Events', section: 'events' },
  ideas: { name: 'Ideas', section: 'ideas' },
  members: { name: 'Members', section: 'members' },
  general: {
    name: 'Settings → General',
    ...settings('workspace-settings'),
  },
  'team-access': {
    name: 'Settings → Team access',
    ...settings('team-settings'),
  },
  'reports-ai': {
    name: 'Settings → Reports & AI',
    ...settings('reports-settings'),
  },
  modules: { name: 'Settings → Modules', ...settings('modules-settings') },
  'events-settings': {
    name: 'Settings → Events',
    ...settings('events-settings'),
  },
  integrations: {
    name: 'Settings → Integrations',
    ...settings('integrations-settings'),
  },
  notifications: {
    name: 'Settings → Notifications',
    ...settings('notifications-settings'),
  },
  preferences: {
    name: 'Settings → Preferences',
    ...settings('preferences-settings'),
  },
  guidance: { name: 'Settings → Guidance', ...settings('guidance-settings') },
} satisfies Record<string, Where & { name: string }>

export type PlaceId = keyof typeof PLACES

// `base` is the workspace's path. Null for a place that is no more.
export function placeHref(id: string, base: string): string | null {
  if (!Object.hasOwn(PLACES, id)) return null
  const place: Where = PLACES[id as PlaceId]
  const page = place.section === 'overview' ? base : `${base}/${place.section}`
  return place.tab ? `${page}?${place.tab}` : page
}
