import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskNotesPanel } from '@/components/tasks/TaskNotesPanel'
import {
  WorkspaceDetailContext,
  WorkspaceDetailContextValue,
} from '@/components/workspaces/WorkspaceDetailContext'

const pulseTyping = vi.fn()
const addTeamNote = vi.fn((_: string) => true)
const addPrivateNote = vi.fn(async (_: string) => true)
let available = true
let privateFor: string | undefined

vi.mock('@/hooks/useTaskPresence', () => ({
  useTaskPresence: () => ({ viewers: [], pulseTyping }),
}))
vi.mock('@/hooks/useTaskFiles', () => ({
  useTaskFiles: () => ({ files: [], uploading: 0, problem: null }),
}))
vi.mock('@/hooks/useTaskNotes', () => ({
  useTaskNotes: () => ({ notes: [], ready: true, addNote: addTeamNote }),
}))
vi.mock('@/hooks/usePrivateNotes', () => ({
  PRIVATE_NOTE_LIMIT: 10_000,
  usePrivateNotes: (userId: string | undefined) => {
    privateFor = userId
    return {
      notes: [],
      available: available && userId !== undefined,
      error: null,
      addNote: addPrivateNote,
    }
  },
}))

const user = { id: 'me', email: 'me@example.com', fullName: 'Me' } as never
function open(isPersonal = false) {
  let panel!: ReactTestRenderer
  act(() => {
    panel = create(
      <WorkspaceDetailContext.Provider
        value={{ isPersonal } as WorkspaceDetailContextValue}
      >
        <TaskNotesPanel taskId="t" workspaceId="w" user={user} members={[]} />
      </WorkspaceDetailContext.Provider>,
    )
  })
  return panel.root
}
const box = (root: ReturnType<typeof open>, placeholder: string) =>
  root.findByProps({ placeholder, 'aria-label': 'New note' })
const type = (field: ReturnType<typeof box>, value: string) =>
  act(() =>
    field.props.onChange({ target: { value, selectionStart: value.length } }),
  )
// Sends the box a field belongs to.
const send = (field: ReturnType<typeof box>) =>
  act(async () => {
    let form = field.parent!
    while (form.type !== 'form') form = form.parent!
    await form.props.onSubmit({ preventDefault: () => {} })
  })

const TEAM = 'Add a note for the team. @ names somebody.'
const MINE = 'Add a note only you can see…'

describe('TaskNotesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    available = true
  })

  it('tells the team who is typing, but not about a private note', () => {
    const root = open()
    type(box(root, MINE), 'Ask for a raise')
    expect(pulseTyping).not.toHaveBeenCalled()
    type(box(root, TEAM), 'Hello')
    expect(pulseTyping).toHaveBeenCalledOnce()
  })

  it('keeps the two drafts apart, and sends each to its own place', async () => {
    const root = open()
    type(box(root, MINE), 'Ask for a raise')
    expect(box(root, TEAM).props.value).toBe('')
    await send(box(root, MINE))
    expect(addPrivateNote).toHaveBeenCalledWith('Ask for a raise', [])
    expect(addTeamNote).not.toHaveBeenCalled()
  })

  it('gives the text back when it was not saved', async () => {
    addPrivateNote.mockResolvedValueOnce(false)
    const root = open()
    type(box(root, MINE), 'Ask for a raise')
    await send(box(root, MINE))
    expect(box(root, MINE).props.value).toBe('Ask for a raise')
  })

  it('has no tabs in the Personal Workspace, nor without the table', () => {
    const tabs = (root: ReturnType<typeof open>) =>
      root.findAllByProps({ 'aria-label': 'Notes' }).length
    expect(tabs(open())).toBe(1)
    expect(tabs(open(true))).toBe(0)
    expect(privateFor).toBeUndefined()
    available = false
    expect(tabs(open())).toBe(0)
  })
})
