import { expect, it } from 'vitest'
import { ContentRow, contentEntry } from '@/lib/planning/palette'

const row = (more: Partial<ContentRow>): ContentRow => ({
  kind: 'message',
  id: 'id',
  title: 'the quote',
  detail: 'Ann',
  target_id: null,
  project_id: null,
  workspace_id: 'w',
  workspace_name: 'Acme',
  workspace_slug: 'acme',
  workspace_type: 'shared',
  workspace_accent: 'forest',
  ...more,
})
const href = (more: Partial<ContentRow>) => {
  const entry = contentEntry(row(more))
  return 'href' in entry ? entry.href : null
}

it('leads to where the text is', () => {
  expect(href({ target_id: 'c' })).toBe('/workspaces/acme/messages?c=c&m=id')
  expect(href({ kind: 'note', target_id: 't' })).toBe(
    '/workspaces/acme/tasks?task=t',
  )
  expect(href({ kind: 'person' })).toBe('/workspaces/acme/members')
  expect(href({ kind: 'file', target_id: 't' })).toContain('/tasks?task=t')
  expect(href({ kind: 'file', project_id: 'p' })).toContain('/projects/p')
  expect(href({ kind: 'file' })).toBe('/workspaces/acme?files')
  expect(contentEntry(row({})).detail).toBe('Ann · Acme')
})
