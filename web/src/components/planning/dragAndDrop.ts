import {
  Accessibility,
  AutoScroller,
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
  defaultPreset,
} from '@dnd-kit/dom'
import type {
  DragDropManager,
  DragEndEvent,
  DragMoveEvent,
  DragOverEvent,
  DragStartEvent,
} from '@dnd-kit/dom'

// How dragging works on every planning page: with a mouse, move a few pixels
// (a click still opens the task); on a phone, hold first, so a swipe still
// scrolls; with the keyboard, Space or Enter on the handle, then the arrow
// keys, and Escape to give up.

export const HOLD_MS = 250

// Put on a control inside a draggable that must not start a drag.
export const NO_DRAG = { 'data-no-drag': '' } as const

const pointerSensor = PointerSensor.configure({
  activationConstraints: event =>
    event.pointerType === 'mouse'
      ? [new PointerActivationConstraints.Distance({ value: 5 })]
      : [
          new PointerActivationConstraints.Delay({
            value: HOLD_MS,
            tolerance: 5,
          }),
        ],
  activatorElements: source => [source.element, source.handle],
  preventActivation: event =>
    event.target instanceof Element &&
    event.target.closest('[data-no-drag]') !== null,
})

// `step` is how far one arrow key moves: the distance to the next column or
// day.
export function planningSensors(step: { x: number; y: number }) {
  return [pointerSensor, KeyboardSensor.configure({ offset: step })]
}

// For a list that is put in order by a handle on each row, which scrolls nothing
// (`touch-none`), so a finger on it can start at once.
export const handleSensors = [
  PointerSensor.configure({
    activationConstraints: [
      new PointerActivationConstraints.Distance({ value: 4 }),
    ],
    activatorElements: source => [source.handle],
  }),
  KeyboardSensor,
]

// For dragging that has a button beside it doing the same, so the keyboard
// needs no drag of its own and the row stays a plain list item.
export const pointerOnly = {
  sensors: [pointerSensor],
  plugins: [
    ...defaultPreset.plugins.filter(plugin => plugin !== Accessibility),
    // Scrolls only right at the edge: the default fifth of a tall list would
    // run away from whoever aims at something near its top.
    AutoScroller.configure({ threshold: { x: 0, y: 0.06 } }),
  ],
}

// Dragging with the keyboard can go past the edge of the screen, where unlike a
// pointer held at the edge nothing scrolls, and a place that is off the screen
// can't be dropped on. Call from `onDragMove`: it brings the place the item is
// about to be over into view, and moves the item along with it.
export function keepInView(event: DragMoveEvent, manager: DragDropManager) {
  const { activatorEvent, position } = event.operation
  if (!event.by || !(activatorEvent instanceof KeyboardEvent)) return
  const x = position.current.x + event.by.x
  const y = position.current.y + event.by.y
  for (const { element } of manager.registry.droppables) {
    if (!element) continue
    const before = element.getBoundingClientRect()
    if (x < before.left || x >= before.right) continue
    if (y < before.top || y >= before.bottom) continue
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const after = element.getBoundingClientRect()
    const scrolled = { x: after.x - before.x, y: after.y - before.y }
    if (!scrolled.x && !scrolled.y) return
    // What is under the item is looked up as it moves, by measurements that
    // would otherwise still be from before the scrolling.
    for (const droppable of manager.registry.droppables)
      droppable.refreshShape()
    // One move for both: a second one in the same moment replaces the first.
    event.preventDefault()
    manager.actions.move({
      to: { x: x + scrolled.x, y: y + scrolled.y },
      propagate: false,
    })
    return
  }
}

type Labelled = { data?: Record<string, unknown> } | null | undefined
const label = (item: Labelled) => String(item?.data?.label ?? '')
const refused = (item: Labelled) => {
  const reason = item?.data?.refused
  return typeof reason === 'string' ? reason : null
}

// What a screen reader says while something is dragged. Everything draggable or
// droppable carries its name in `data.label`, and a place that won't take what
// is being dragged says why in `data.refused`.
export const planningPlugins = [
  ...defaultPreset.plugins,
  Accessibility.configure({
    screenReaderInstructions: {
      draggable:
        'Press Space to pick it up, use the arrow keys to move it, Space again to drop it, or Escape to cancel.',
    },
    announcements: {
      dragstart: ({ operation }: DragStartEvent) =>
        operation.source ? `Picked up ${label(operation.source)}.` : undefined,
      dragover: ({ operation: { source, target } }: DragOverEvent) =>
        source && target
          ? [`${label(source)} is over ${label(target)}.`, refused(target)]
              .filter(Boolean)
              .join(' ')
          : undefined,
      dragend: ({ operation, canceled }: DragEndEvent) => {
        if (!operation.source) return undefined
        return canceled || !operation.target || refused(operation.target)
          ? `${label(operation.source)} was put back.`
          : `Dropped ${label(operation.source)} on ${label(operation.target)}.`
      },
    },
  }),
]
