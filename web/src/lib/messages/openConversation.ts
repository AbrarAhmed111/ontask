// The conversation on screen, so that its messages do not also pop up, ring or
// toast while they are being read.
let open: string | null = null

export function setOpenConversation(id: string | null) {
  open = id
}

export function isBeingRead(
  entityType: string | null | undefined,
  entityId: string | null | undefined,
): boolean {
  return (
    entityType === 'conversation' &&
    open !== null &&
    entityId === open &&
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    document.hasFocus()
  )
}
