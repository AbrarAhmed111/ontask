'use client'

import { createContext, useContext } from 'react'

export type AskPanelValue = {
  isOpen: boolean
  // Opens the chat, and asks this right away if there is something to ask.
  open: (question?: string) => void
  close: () => void
}

export const AskPanelContext = createContext<AskPanelValue | null>(null)

// Null where there is no chat: outside a workspace, and with AI turned off.
export const useAskPanel = () => useContext(AskPanelContext)

// How wide the chat is next to a page.
export const ASK_WIDTH = 420
