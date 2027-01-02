'use client'

import {
  CSSProperties,
  ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AskPanel } from '@/components/ai/AskPanel'
import { ASK_WIDTH, AskPanelContext } from '@/components/ai/AskPanelContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useAsk } from '@/hooks/useAsk'

// Ask OnTask beside the pages of a workspace. It lives above them, so that it
// stays as it is while somebody goes from one page to another, and an answer
// goes on while it is closed.
export function AskProvider({ children }: { children: ReactNode }) {
  const { user, workspaceId, workspace } = useWorkspaceDetail()
  const conversation = useAsk(user.id, workspaceId)
  const [isOpen, setIsOpen] = useState(false)
  const opener = useRef<Element | null>(null)
  const ask = useRef(conversation.ask)
  ask.current = conversation.ask
  const enabled = Boolean(workspace?.aiEnabled)

  const open = useCallback((question?: string) => {
    opener.current = document.activeElement
    setIsOpen(true)
    if (question) void ask.current(question)
  }, [])
  const close = useCallback(() => {
    setIsOpen(false)
    // Back to where it was opened from, if that is still there.
    if (opener.current instanceof HTMLElement && opener.current.isConnected)
      opener.current.focus({ preventScroll: true })
  }, [])
  const shown = isOpen && enabled
  const value = useMemo(
    () => (enabled ? { isOpen: shown, open, close } : null),
    [enabled, shown, open, close],
  )

  return (
    <AskPanelContext.Provider value={value}>
      {/* A wide screen has room for both: the page moves over. */}
      <div
        style={
          { '--ask-room': shown ? `${ASK_WIDTH}px` : '0px' } as CSSProperties
        }
        className="xl:pr-[var(--ask-room)] xl:motion-safe:transition-[padding] xl:motion-safe:duration-200 print:!pr-0"
      >
        {children}
      </div>
      {shown && workspace && (
        <AskPanel
          workspace={workspace}
          conversation={conversation}
          onClose={close}
        />
      )}
    </AskPanelContext.Provider>
  )
}
