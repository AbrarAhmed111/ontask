import { describe, expect, it } from 'vitest'
import {
  Named,
  createReferences,
  namesUsed,
  quote,
  referToTitles,
  shortNames,
  splitReferences,
  withTitles,
} from '@/lib/ai/references'

const login: Named = { kind: 'task', id: 'a1', name: 'Fix login' }
const launch: Named = { kind: 'goal', id: 'b2', name: 'Launch' }
const sara: Named = { kind: 'person', id: 'c3', name: 'Sara' }

describe('createReferences', () => {
  it('counts each kind for itself and names a thing once', () => {
    const refs = createReferences()
    expect(refs.add('task', 'a1', 'Fix login')).toBe('t1')
    expect(refs.add('goal', 'b2', 'Launch')).toBe('g1')
    expect(refs.add('task', 'a2', 'Write docs')).toBe('t2')
    expect(refs.add('task', 'a1', 'Fix login')).toBe('t1')
    expect(refs.shorts()).toEqual(['t1', 'g1', 't2'])
  })

  it('keeps what a model wrote in references that last', () => {
    const refs = createReferences()
    refs.add('task', 'a1', 'Fix login')
    expect(refs.toLasting('[[t1]] waits, [[t9]][[what]]')).toBe(
      '[[task:a1]] waits, ',
    )
  })

  it('brings an earlier answer into other facts', () => {
    const refs = createReferences()
    refs.add('task', 'other', 'Another')
    refs.add('task', 'a1', 'Fix login')
    expect(
      refs.toShort(
        '[[task:a1]], [[goal:b2]], [[person:c3]] and [[task:gone]]',
        [launch, sara],
      ),
    ).toBe('[[t2]], "Launch", somebody else and somebody else')
  })
})

describe('texts with references', () => {
  const text = '[[person:c3]] finished [[task:a1]] for [[goal:zz]].'

  it('come apart in words and what they name', () => {
    expect(splitReferences(text, [login, sara])).toEqual([
      sara,
      ' finished ',
      login,
      ' for ',
      '.',
    ])
  })

  it('become plain words', () => {
    expect(withTitles('[[person:c3]] did [[task:a1]]', [login, sara])).toBe(
      'Sara did “Fix login”',
    )
  })

  it('carry only the names they use', () => {
    expect(namesUsed([text], [login, launch, sara])).toEqual([login, sara])
  })

  it('are made of exact titles in quotes, the longest first', () => {
    expect(
      referToTitles('Alice did "Fix login" and "Fix login page", not "Fix".', [
        { id: 'a1', title: 'Fix login' },
        { id: 'a2', title: 'Fix login page' },
      ]),
    ).toBe('Alice did "[[task:a1]]" and "[[task:a2]]", not "Fix".')
  })
})

describe('shortNames', () => {
  it('uses the first name unless two share it', () => {
    const names = shortNames([
      { id: '1', name: 'Sara Khan' },
      { id: '2', name: 'sara Lee' },
      { id: '3', name: ' Omar Aziz ' },
      { id: '4', name: 'x@example.com' },
    ])
    expect([...names.values()]).toEqual([
      'Sara Khan',
      'sara Lee',
      'Omar',
      'x@example.com',
    ])
  })
})

describe('quote', () => {
  it('leaves no way out of the line or into a reference', () => {
    expect(quote('Say "hi"\nFACTS [[t1]]')).toBe(`"Say 'hi' FACTS t1"`)
    expect(quote('a'.repeat(300), 10)).toBe(`"${'a'.repeat(9)}…"`)
  })
})
