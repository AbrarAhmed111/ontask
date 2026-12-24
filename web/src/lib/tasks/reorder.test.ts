import { describe, expect, it } from 'vitest'
import { fullListIndexes } from '@/lib/tasks/reorder'

const list = (...ids: string[]) => ids.map(id => ({ id }))

describe('fullListIndexes', () => {
  it('skips over tasks the list on screen leaves out', () => {
    const all = list('done', 'a', 'done2', 'b')
    expect(fullListIndexes(all, list('a', 'b'), 1, 0)).toEqual([3, 1])
  })

  it('changes nothing when every task is shown', () => {
    expect(fullListIndexes(list('a', 'b'), list('a', 'b'), 0, 1)).toEqual([
      0, 1,
    ])
  })

  it('refuses a position that is not a task', () => {
    const all = list('a', 'b')
    // Something else dropped on the list reads as NaN.
    expect(fullListIndexes(all, all, NaN, 0)).toBeNull()
    expect(fullListIndexes(all, list('a', 'gone'), 1, 0)).toBeNull()
  })
})
