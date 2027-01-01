import { expect, it } from 'vitest'
import { draftFromText } from '@/lib/tasks/draft'

it('makes a task of a message', () => {
  expect(draftFromText(' Call the printer ')).toEqual({
    name: 'Call the printer',
    description: '',
  })
  expect(draftFromText('Call them\n<b>today</b>')).toEqual({
    name: 'Call them',
    description: '<p>Call them</p><p>&lt;b&gt;today&lt;/b&gt;</p>',
  })
  const long = draftFromText('word '.repeat(60))
  expect(long.name.length).toBeLessThanOrEqual(120)
  expect(long.description).toContain('word word')
})
