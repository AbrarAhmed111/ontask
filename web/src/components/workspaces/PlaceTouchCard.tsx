'use client'

import { ReactNode, useState } from 'react'
import { CheckCheck } from 'lucide-react'
import { ActionSheet } from '@/components/ui/ActionSheet'
import { SwipeRow } from '@/components/ui/SwipeRow'
import { useOpenPage } from '@/hooks/useOpenPage'

export type PlacePage = { label: string; icon: ReactNode; href: string }

// A card of the workspaces page. Held down on a phone, it offers the pages
// behind it and to mark what is unread there as read.
export function PlaceTouchCard({
  name,
  pages,
  unread,
  onMarkRead,
  children,
}: {
  name: string
  pages: PlacePage[]
  unread: number
  onMarkRead: () => void
  children: ReactNode
}) {
  const [isOpen, setOpen] = useState(false)
  const openPage = useOpenPage()
  return (
    <>
      <SwipeRow className="rounded-2xl" onHold={() => setOpen(true)}>
        {children}
      </SwipeRow>
      {/* Outside the row, which would otherwise take its touches for its own. */}
      {isOpen && (
        <ActionSheet
          title={name}
          actions={[
            ...pages.map(({ label, icon, href }) => ({
              label,
              icon,
              run: () => openPage(href),
            })),
            ...(unread > 0
              ? [
                  {
                    label: 'Mark all as read',
                    icon: <CheckCheck size={20} />,
                    run: onMarkRead,
                  },
                ]
              : []),
          ]}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
