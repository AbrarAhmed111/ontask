import {
  BarChart3,
  CalendarClock,
  ClipboardList,
  FolderKanban,
  LayoutDashboard,
  Lightbulb,
  ListChecks,
  Settings2,
  SquareKanban,
  Sun,
  Users,
} from 'lucide-react'
import type { ComponentType } from 'react'
import { MessagesIcon } from '@/components/messages/MessagesIcon'
import type { TourAnchor } from '@/lib/tourAnchors'

export type WorkspaceSection =
  | 'overview'
  | 'today'
  | 'my-work'
  | 'tasks'
  | 'projects'
  | 'messages'
  | 'daily-updates'
  | 'reports'
  | 'events'
  | 'ideas'
  | 'members'
  | 'settings'
  // On a phone: the pages that have no tab. Not listed in the sidebar.
  | 'more'

type Section = {
  id: WorkspaceSection
  label: string
  icon: ComponentType<{ size?: number; className?: string }>
  // A personal workspace has no members to list, so it has no Members page.
  sharedOnly?: boolean
  // One person's own work across every workspace, so it has one place.
  personalOnly?: boolean
  // Opened from another page, which stands for it in the lists of pages.
  partOf?: WorkspaceSection
  // Hidden in a shared workspace whose owner turned Events off.
  eventsModule?: boolean
  // What an onboarding tour points at for this entry. It is rendered twice —
  // a sidebar icon from `sm:` up and a tab below it — and only one is ever
  // displayed (see lib/tourAnchors).
  tour?: TourAnchor
}

const SECTIONS: Section[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    tour: 'page-overview',
  },
  {
    id: 'today',
    label: 'Today',
    icon: Sun,
    personalOnly: true,
  },
  {
    id: 'my-work',
    label: 'All my tasks',
    icon: ListChecks,
    personalOnly: true,
    partOf: 'today',
  },
  // Every task, in and out of Goals, on a board.
  {
    id: 'tasks',
    label: 'Tasks',
    icon: SquareKanban,
  },
  // Goals grouped, with people, clients, updates and files. One person's own
  // work needs no roles or clients, so a personal workspace has Goals only.
  {
    id: 'projects',
    label: 'Projects',
    icon: FolderKanban,
    sharedOnly: true,
  },
  // Conversations between the members and with clients, one to one or in a group. Only those in a conversation
  // can read it.
  {
    id: 'messages',
    label: 'Inbox',
    icon: MessagesIcon,
    sharedOnly: true,
  },
  // What each member reports before standup. A personal workspace has nobody to
  // report to, so it has no such page.
  {
    id: 'daily-updates',
    label: 'Daily Updates',
    icon: ClipboardList,
    sharedOnly: true,
    tour: 'page-daily-updates',
  },
  // Statistics per member over any range, with charts and an export.
  {
    id: 'reports',
    label: 'Reports',
    icon: BarChart3,
  },
  // Personal and workspace events with reminders. In the Personal Workspace it
  // lists the user's own personal events from every workspace.
  {
    id: 'events',
    label: 'Events',
    icon: CalendarClock,
    eventsModule: true,
  },
  {
    id: 'ideas',
    label: 'Ideas',
    icon: Lightbulb,
    tour: 'page-ideas',
  },
  {
    id: 'members',
    label: 'Members',
    icon: Users,
    sharedOnly: true,
    tour: 'workspace-members',
  },
  // Every member gets Settings: their own preferences are always there, and
  // the workspace's details are editable only by its owner (the page itself
  // gates that).
  { id: 'settings', label: 'Settings', icon: Settings2, tour: 'settings' },
]

// The pages of one workspace, in the order they are listed.
export const sectionsOf = ({
  isPersonal,
  eventsOff,
}: {
  isPersonal: boolean
  eventsOff: boolean
}) =>
  SECTIONS.filter(
    section =>
      !section.partOf &&
      !(isPersonal ? section.sharedOnly : section.personalOnly) &&
      !(section.eventsModule && eventsOff),
  )

// The tabs at the bottom of a phone; everything else is under More. The button
// for a new task sits after the first two.
export const phoneTabsOf = (isPersonal: boolean): WorkspaceSection[] =>
  isPersonal
    ? ['today', 'tasks', 'events', 'more']
    : ['overview', 'tasks', 'messages', 'more']

export const sectionLabel = (id: WorkspaceSection): string =>
  id === 'more'
    ? 'More'
    : (SECTIONS.find(section => section.id === id)?.label ?? '')

export const sectionIcon = (id: WorkspaceSection | undefined) =>
  SECTIONS.find(section => section.id === id)?.icon ?? LayoutDashboard

// The entry to highlight in a list of pages.
export const listedSection = (id: WorkspaceSection): WorkspaceSection =>
  SECTIONS.find(section => section.id === id)?.partOf ?? id
