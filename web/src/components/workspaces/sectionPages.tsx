'use client'

import { ComponentType, lazy } from 'react'
import type { WorkspaceSection } from '@/lib/workspaceSections'

// The pages of a workspace, for opening one without the server: the same files
// the router uses for an address that is loaded from it.
const LOADERS: Record<
  WorkspaceSection,
  () => Promise<{ default: ComponentType }>
> = {
  overview: () => import('@/app/workspaces/[workspaceSlug]/page'),
  today: () => import('@/app/workspaces/[workspaceSlug]/today/page'),
  'my-work': () => import('@/app/workspaces/[workspaceSlug]/my-work/page'),
  tasks: () => import('@/app/workspaces/[workspaceSlug]/tasks/page'),
  projects: () => import('@/app/workspaces/[workspaceSlug]/projects/page'),
  messages: () => import('@/app/workspaces/[workspaceSlug]/messages/page'),
  'daily-updates': () =>
    import('@/app/workspaces/[workspaceSlug]/daily-updates/page'),
  reports: () => import('@/app/workspaces/[workspaceSlug]/reports/page'),
  events: () => import('@/app/workspaces/[workspaceSlug]/events/page'),
  ideas: () => import('@/app/workspaces/[workspaceSlug]/ideas/page'),
  members: () => import('@/app/workspaces/[workspaceSlug]/members/page'),
  settings: () => import('@/app/workspaces/[workspaceSlug]/settings/page'),
  more: () => import('@/app/workspaces/[workspaceSlug]/more/page'),
}
const loadProject = () =>
  import('@/components/projects/ProjectPageClient').then(module => ({
    default: module.ProjectPageClient,
  }))

// Its file is gone from the server after an update of OnTask: the whole page,
// loaded anew, brings the current ones.
const orReload =
  <T,>(load: () => Promise<T>) =>
  () =>
    load().catch(() => {
      window.location.reload()
      return new Promise<T>(() => {})
    })

const PAGES = Object.fromEntries(
  Object.entries(LOADERS).map(([id, load]) => [id, lazy(orReload(load))]),
) as unknown as Record<WorkspaceSection, ComponentType>
const Project = lazy(orReload(loadProject))

// 'projects/<id>', or a section.
const PROJECT = /^projects\/([^/]+)$/
const sectionOf = (page: string): WorkspaceSection | null => {
  if (page === '') return 'overview'
  if (PROJECT.test(page)) return 'projects'
  return page !== 'overview' && Object.hasOwn(LOADERS, page)
    ? (page as WorkspaceSection)
    : null
}

export const hasPage = (page: string, missing: WorkspaceSection[]) => {
  const section = sectionOf(page)
  return section !== null && !missing.includes(section)
}

export function SectionPage({ page }: { page: string }) {
  const projectId = PROJECT.exec(page)?.[1]
  if (projectId) return <Project key={projectId} projectId={projectId} />
  const Page = PAGES[sectionOf(page) ?? 'overview']
  return <Page />
}

// Loads their files ahead. One that fails is asked for again when it is opened.
export function loadPages(missing: WorkspaceSection[]) {
  for (const [id, load] of Object.entries(LOADERS))
    if (!missing.includes(id as WorkspaceSection)) load().catch(() => {})
  if (!missing.includes('projects')) loadProject().catch(() => {})
}
