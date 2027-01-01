import { describe, expect, it } from 'vitest'
import {
  FoundRow,
  PaletteEntry,
  PaletteWorkspace,
  askEntries,
  chooseEntries,
  fitsTitle,
  foundEntry,
  goToEntries,
} from '@/lib/planning/palette'

const workspace = (
  id: string,
  over: Partial<PaletteWorkspace> = {},
): PaletteWorkspace => ({
  id,
  name: id,
  slug: id.toLowerCase(),
  type: 'shared',
  accent: 'ocean',
  eventsEnabled: true,
  ...over,
})
const mine = workspace('mine', {
  type: 'personal',
  name: "Alice's workspace",
  slug: 'personal-workspace',
})
const all = [workspace('Zebra'), workspace('Acme'), mine]
const lines = (entries: PaletteEntry[]) =>
  entries.map(entry => [entry.label, entry.detail].filter(Boolean).join(' @ '))
const href = (entry: PaletteEntry | undefined) =>
  entry && 'href' in entry ? entry.href : null

describe('goToEntries', () => {
  it('offers the few always at hand while nothing is typed', () => {
    expect(lines(goToEntries(' ', all, 'Acme'))).toEqual([
      'Today',
      'All my tasks',
      'Add a task',
      'Switch workspace',
    ])
  })

  it('does not offer to switch with nowhere to switch to', () => {
    expect(lines(goToEntries('', [mine], 'mine'))).not.toContain(
      'Switch workspace',
    )
    expect(lines(goToEntries('', []))).toEqual([
      'Today',
      'All my tasks',
      'Add a task',
    ])
  })

  it('finds a page in every workspace, the one on screen first', () => {
    const found = goToEntries('rep', all, 'Zebra')
    expect(lines(found)).toEqual([
      'Reports @ Zebra',
      'Reports @ Personal Workspace',
      'Reports @ Acme',
    ])
    expect(found.map(href)).toEqual([
      '/workspaces/zebra/reports',
      '/workspaces/personal-workspace/reports',
      '/workspaces/acme/reports',
    ])
  })

  it('finds a workspace by name, without every page of it', () => {
    const found = goToEntries('acme', all)
    expect(lines(found)).toEqual(['Acme'])
    expect(href(found[0])).toBe('/workspaces/acme')
    expect(lines(goToEntries('acme rep', all))).toEqual(['Reports @ Acme'])
    expect(lines(goToEntries('personal', all))).toEqual(['Personal Workspace'])
  })

  it('lists only the pages a workspace has', () => {
    const noEvents = [workspace('Acme', { eventsEnabled: false }), mine]
    expect(lines(goToEntries('events', noEvents))).toEqual([
      'Events @ Personal Workspace',
    ])
    expect(lines(goToEntries('members', all))).toEqual([
      'Members @ Acme',
      'Members @ Zebra',
    ])
  })

  it('puts what starts with the text first, and stops at five', () => {
    expect(lines(goToEntries('t', all, 'Acme'))).toEqual([
      'Today',
      'Tasks @ Acme',
      'Tasks @ Personal Workspace',
      'Tasks @ Zebra',
      'All my tasks',
    ])
  })

  it('knows "new task" as adding one', () => {
    expect(lines(goToEntries('new task', all))).toEqual(['Add a task'])
  })
})

describe('chooseEntries', () => {
  it('starts with the workspace on screen when adding a task', () => {
    const found = chooseEntries('add', '', all, 'Zebra')
    expect(lines(found)).toEqual(['Zebra', 'Personal Workspace', 'Acme'])
    expect(href(found[0])).toBe('/workspaces/zebra/tasks?new')
  })

  it('leaves it out when switching, and narrows as you type', () => {
    expect(lines(chooseEntries('switch', '', all, 'Zebra'))).toEqual([
      'Personal Workspace',
      'Acme',
    ])
    const found = chooseEntries('switch', 'ac', all, 'Zebra')
    expect(found.map(href)).toEqual(['/workspaces/acme'])
  })
})

describe('foundEntry', () => {
  const row = (over: Partial<FoundRow>): FoundRow => ({
    kind: 'task',
    id: 'x',
    title: 'Fix login',
    status: 'queued',
    goal_id: null,
    goal_name: null,
    workspace_id: 'Acme',
    workspace_name: 'Acme',
    workspace_slug: 'acme',
    workspace_type: 'shared',
    workspace_accent: 'ocean',
    ...over,
  })

  it('links each kind to where it opens', () => {
    const kinds = ['task', 'goal', 'event', 'idea'] as const
    expect(kinds.map(kind => href(foundEntry(row({ kind }))))).toEqual([
      '/workspaces/acme/tasks?task=x',
      '/workspaces/acme?goal=x',
      '/workspaces/acme/events?event=x',
      '/workspaces/acme/ideas?idea=x',
    ])
  })

  it('says where it is, and that it is over', () => {
    expect(
      foundEntry(row({ status: 'completed', goal_name: 'Launch' })).detail,
    ).toBe('Done · Launch · Acme')
    expect(foundEntry(row({ kind: 'goal', status: 'archived' })).detail).toBe(
      'Archived · Acme',
    )
  })

  it('uses the one address and name of a Personal Workspace', () => {
    const entry = foundEntry(
      row({
        workspace_type: 'personal',
        workspace_slug: 'personal-1f3a',
        workspace_name: "Alice's workspace",
      }),
    )
    expect(href(entry)).toBe('/workspaces/personal-workspace/tasks?task=x')
    expect(entry.detail).toBe('Personal Workspace')
  })
})

describe('askEntries', () => {
  const withAi = [workspace('Acme', { aiEnabled: true }), workspace('Zebra')]

  it('turns what is typed into a question about the workspace on screen', () => {
    expect(askEntries(' what is late? ', withAi, 'Acme')).toEqual([
      expect.objectContaining({
        label: 'Ask “what is late?”',
        detail: 'Acme',
        ask: 'what is late?',
      }),
    ])
    expect(lines(askEntries('', withAi, 'Acme'))).toEqual([
      'Ask OnTask a question @ Acme',
    ])
  })

  it('offers nothing where there is no AI', () => {
    expect(askEntries('late', withAi, 'Zebra')).toEqual([])
    expect(askEntries('late', withAi)).toEqual([])
  })
})

describe('fitsTitle', () => {
  it('is the rule the database uses', () => {
    expect(fitsTitle('Fix login error', 'ERROR  fix')).toBe(true)
    expect(fitsTitle('Fix login error', 'fix logout')).toBe(false)
    expect(fitsTitle('Anything', ' ')).toBe(true)
  })
})
