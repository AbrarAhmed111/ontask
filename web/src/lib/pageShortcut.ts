// Whether a key pressed by itself may do something on the page: not while
// somebody types, holds another key, or has a dialog, menu or tour open.
export function isPageShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.repeat) return false
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  const target = event.target
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest('input, textarea, select, [role="listbox"]'))
  )
    return false
  return !document.querySelector(
    '[aria-modal="true"], [role="dialog"], [role="listbox"], [role="menu"]',
  )
}
