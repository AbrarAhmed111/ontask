import { RefObject, useEffect, useLayoutEffect } from 'react'

const GAP = 8
const EDGE = 8

// Nothing to lay out on the server, where React warns about layout effects.
const useBrowserLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

export type Box = { left: number; top: number; right: number; bottom: number }

// Where a panel goes next to its trigger, on the side with room for it. It is
// never wider or taller than what is left of the screen.
export function placePanel({
  anchor,
  width,
  height,
  screen,
  align,
  above,
  gap = GAP,
}: {
  anchor: Box
  width: number
  height: number
  screen: { width: number; height: number }
  align: 'left' | 'right'
  // The side it should be on, if there is room there.
  above: boolean
  gap?: number
}) {
  const roomBelow = screen.height - EDGE - anchor.bottom - gap
  const roomAbove = anchor.top - gap - EDGE
  const [room, otherRoom] = above
    ? [roomAbove, roomBelow]
    : [roomBelow, roomAbove]
  const isAbove = height > room && otherRoom > room ? !above : above
  const maxHeight = Math.max(80, isAbove ? roomAbove : roomBelow)
  // Lined up with the other edge of the trigger if it would leave the screen.
  const isRight = align === 'right' || anchor.left + width > screen.width - EDGE
  const left = isRight ? anchor.right - width : anchor.left
  return {
    isAbove,
    maxHeight,
    left: Math.max(EDGE, Math.min(left, screen.width - width - EDGE)),
    top: isAbove
      ? anchor.top - gap - Math.min(height, maxHeight)
      : anchor.bottom + gap,
  }
}

// Draws an element in the browser's top layer: over everything, and not cut off
// by a card with rounded corners, a dialog that scrolls or a blurred header. It
// stays where it is in the document, so focus and the workspace colour are
// those of what is around it. A browser without the top layer shows the element
// as its classes say.
function showInTopLayer(element: HTMLElement) {
  if (!element.showPopover) return false
  // "manual" because what opened it decides when it closes.
  element.setAttribute('popover', 'manual')
  if (!element.matches(':popover-open')) element.showPopover()
  return true
}

// For the invisible layer behind a panel that closes it on an outside click.
export function useTopLayer(ref: RefObject<HTMLElement | null>) {
  useBrowserLayoutEffect(() => {
    if (ref.current) showInTopLayer(ref.current)
  }, [ref])
}

// For a panel next to its trigger. The panel's parent has to be a wrapper
// around the trigger; the panel stays next to it while the page moves.
export function useTopLayerPanel(
  ref: RefObject<HTMLElement | null>,
  {
    align = 'left',
    placement = 'below',
    matchWidth = false,
    gap = GAP,
  }: {
    align?: 'left' | 'right'
    placement?: 'below' | 'above'
    // At least as wide as the trigger; wider, up to 20rem, for longer names.
    matchWidth?: boolean
    gap?: number
  } = {},
) {
  useBrowserLayoutEffect(() => {
    const panel = ref.current
    const anchor = panel?.parentElement
    if (!panel || !anchor || !showInTopLayer(panel)) return
    // Over what the browser gives a popover: centred, with its own colours.
    Object.assign(panel.style, {
      position: 'fixed',
      right: 'auto',
      bottom: 'auto',
      margin: '0',
      color: 'inherit',
      overflow: 'hidden auto',
    })

    // The side is chosen once, so that it does not jump while it is open.
    let above: boolean | null = null
    const place = () => {
      const box = anchor.getBoundingClientRect()
      if (matchWidth) {
        panel.style.width = 'max-content'
        panel.style.minWidth = `${box.width}px`
        panel.style.maxWidth = `min(100vw - 1rem, max(${box.width}px, 20rem))`
      }
      const scrolled = panel.scrollTop
      panel.style.maxHeight = ''
      const height = panel.offsetHeight
      const view = window.visualViewport
      const at = placePanel({
        anchor: box,
        width: panel.offsetWidth,
        height,
        screen: {
          width: document.documentElement.clientWidth,
          // Without what the keyboard of a phone covers.
          height: view ? view.offsetTop + view.height : window.innerHeight,
        },
        align,
        above: above ?? placement === 'above',
        gap,
      })
      above ??= at.isAbove
      if (height > at.maxHeight) {
        panel.style.maxHeight = `${at.maxHeight}px`
        panel.scrollTop = scrolled
      }
      panel.style.left = `${at.left}px`
      panel.style.top = `${at.top}px`
      panel.style.transformOrigin = `${at.isAbove ? 'bottom' : 'top'} ${align}`
    }
    place()

    // Scrolling inside the panel itself moves nothing.
    const onScroll = (event: Event) => {
      if (!panel.contains(event.target as Node)) place()
    }
    // A list that gets shorter while searching, or a trigger that grows.
    const sizes = new ResizeObserver(place)
    sizes.observe(panel)
    sizes.observe(anchor)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      sizes.disconnect()
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [ref, align, placement, matchWidth, gap])
}
