'use client'

import { useState } from 'react'
import { SidebarControl } from '@/components/workspaces/SidebarControl'
import { useSidebarMode } from '@/lib/sidebarMode'
import { tourAnchor } from '@/lib/tourAnchors'
import type { sectionsOf, WorkspaceSection } from '@/lib/workspaceSections'

// The workspace's pages, from `sm:` up (a phone gets a row of tabs in the
// header instead), with the control for how the sidebar shows at the bottom.
//
// `data-open` drives the `sidebar-open:` classes (see tailwind.config.ts):
// "true" and "false" are fixed, "hover" is open while the mouse or keyboard
// focus is inside.
export function WorkspaceSidebar({
  items,
  highlighted,
  onSectionChange,
}: {
  items: ReturnType<typeof sectionsOf>
  highlighted: WorkspaceSection
  onSectionChange: (section: WorkspaceSection) => void
}) {
  const mode = useSidebarMode()
  const [menuOpen, setMenuOpen] = useState(false)
  const onHover = mode === 'hover'
  const open = onHover && !menuOpen ? 'hover' : mode !== 'collapsed'

  return (
    // The width the page makes room for. On hover the box inside grows past it,
    // over the page. With its menu open the sidebar goes above the header and
    // the live comments, so a click on either closes the menu.
    <aside
      data-open={String(open)}
      className={`sidebar sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 transition-[width] duration-200 motion-reduce:transition-none sm:block ${
        mode === 'expanded' ? 'w-56' : 'w-[68px]'
      } ${menuOpen ? 'z-50' : 'z-20'}`}
    >
      <div
        className={`flex h-full w-[68px] flex-col border-r border-line/70 pb-4 pt-3 transition-[width,box-shadow] duration-200 motion-reduce:transition-none sidebar-open:w-56 ${
          onHover ? 'bg-paper sidebar-open:shadow-xl' : ''
        }`}
      >
        <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden px-2 py-1">
          {items.map(item => {
            const Icon = item.icon
            const active = highlighted === item.id
            return (
              <button
                type="button"
                key={item.id}
                {...(item.tour && tourAnchor(item.tour))}
                onClick={() => onSectionChange(item.id)}
                title={mode === 'collapsed' ? item.label : undefined}
                className={`flex shrink-0 items-center rounded-xl py-2.5 text-left text-xs font-semibold transition ${
                  active
                    ? 'bg-[var(--ws-accent,#375b4b)] text-on-accent shadow-sm'
                    : 'text-muted hover:bg-slate-100 hover:text-ink'
                }`}
              >
                {/* As wide as the narrow sidebar's button, so the icons stay
                    where they are while it opens. */}
                <span className="grid w-[51px] shrink-0 place-items-center">
                  <Icon size={16} />
                </span>
                <span className="whitespace-nowrap opacity-0 transition-opacity duration-200 motion-reduce:transition-none sidebar-open:opacity-100">
                  {item.label}
                </span>
              </button>
            )
          })}
        </nav>
        <div className="shrink-0 px-4 pt-2">
          <SidebarControl open={menuOpen} onOpenChange={setMenuOpen} />
        </div>
      </div>
    </aside>
  )
}
