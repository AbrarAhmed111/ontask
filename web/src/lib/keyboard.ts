// Smaller differences are the browser's own bars coming and going.
const KEYBOARD_MIN = 120

// How much of the bottom of the page the on-screen keyboard covers. A page
// keeps its height when the keyboard opens; only the visible part shrinks.
export function keyboardInset(
  pageHeight: number,
  visible: { height: number; offsetTop: number; scale: number },
): number {
  // Zoomed in: the visible part is small for another reason.
  if (visible.scale > 1.01) return 0
  const covered = Math.round(pageHeight - visible.height - visible.offsetTop)
  return covered >= KEYBOARD_MIN ? covered : 0
}

// Keeps these on <html>, for what sits at the bottom of the screen or fills it:
//   --keyboard        what the keyboard covers of the bottom
//   --home-bar        the room for the home bar, none while the keyboard is over it
//   --visible-top, --visible-height   the part of the screen that can be seen.
//     An iPhone moves the page up by itself to show the field being typed in.
const NAMES = [
  '--keyboard',
  '--home-bar',
  '--visible-top',
  '--visible-height',
] as const
export function watchKeyboard(): () => void {
  const visible = window.visualViewport
  if (!visible) return () => {}
  const root = document.documentElement
  const update = () => {
    const isOpen =
      keyboardInset(root.clientHeight, {
        height: visible.height,
        offsetTop: 0,
        scale: visible.scale,
      }) > 0
    if (!isOpen) {
      for (const name of NAMES) root.style.removeProperty(name)
      return
    }
    const { height, offsetTop } = visible
    const covered = keyboardInset(root.clientHeight, visible)
    root.style.setProperty('--keyboard', `${covered}px`)
    root.style.setProperty('--home-bar', '0px')
    root.style.setProperty('--visible-top', `${Math.round(offsetTop)}px`)
    root.style.setProperty('--visible-height', `${Math.round(height)}px`)
  }
  update()
  visible.addEventListener('resize', update)
  visible.addEventListener('scroll', update)
  return () => {
    visible.removeEventListener('resize', update)
    visible.removeEventListener('scroll', update)
    for (const name of NAMES) root.style.removeProperty(name)
  }
}
