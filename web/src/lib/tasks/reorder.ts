// A drag reports positions in the list on screen, which may leave tasks out
// (finished ones, say). Reordering works on the whole list, so the positions
// are looked up there. Null when either task is no longer in it.
export function fullListIndexes<T extends { id: string }>(
  all: T[],
  shown: T[],
  from: number,
  to: number,
): [number, number] | null {
  const indexOf = (position: number) =>
    all.findIndex(task => task.id === shown[position]?.id)
  const fromIndex = indexOf(from)
  const toIndex = indexOf(to)
  return fromIndex < 0 || toIndex < 0 ? null : [fromIndex, toIndex]
}
