'use client'

import { FormEvent, useState } from 'react'
import { LogOut, UserPlus, X } from 'lucide-react'
import { PeoplePicker } from '@/components/messages/PeoplePicker'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import type { useConversations } from '@/hooks/useConversations'
import type { Outcome } from '@/hooks/useProjects'
import { Conversation, nameOf } from '@/lib/messages/messages'
import type { WorkspaceMember } from '@/types/workspace'

// The name and the people of a group. Anybody in it may add somebody; taking
// somebody out is for whoever started it.
export function GroupModal({
  conversation,
  meId,
  members,
  actions,
  onLeft,
  onClose,
}: {
  conversation: Conversation
  meId: string
  members: WorkspaceMember[]
  actions: Pick<
    ReturnType<typeof useConversations>,
    'rename' | 'addPeople' | 'removePerson'
  >
  onLeft: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(conversation.name ?? '')
  const [adding, setAdding] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [leaving, setLeaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isMine = conversation.createdBy === meId
  const others = members.filter(
    member => !conversation.people.some(p => p.userId === member.userId),
  )

  const run = async (action: () => Promise<Outcome>) => {
    setBusy(true)
    setError(null)
    const result = await action()
    setBusy(false)
    if (!result.success) setError(result.error)
    return result.success
  }

  const rename = (event: FormEvent) => {
    event.preventDefault()
    void run(() => actions.rename(conversation.id, name))
  }
  const add = async () => {
    if (await run(() => actions.addPeople(conversation.id, chosen))) {
      setChosen([])
      setAdding(false)
    }
  }
  const leave = async () => {
    setLeaving(false)
    if (await run(() => actions.removePerson(conversation.id, meId))) onLeft()
  }

  return (
    <Modal title="Group" onClose={onClose}>
      <div className="space-y-5">
        <form onSubmit={rename}>
          <label
            htmlFor="group-name"
            className="block text-xs font-semibold text-ink"
          >
            Name
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="group-name"
              value={name}
              onChange={event => setName(event.target.value)}
              maxLength={80}
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2.5 text-xs text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]"
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={
                busy || !name.trim() || name.trim() === conversation.name
              }
            >
              Save
            </Button>
          </div>
        </form>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-ink">
              People{' '}
              <span className="font-mono font-normal text-muted">
                {conversation.people.length}
              </span>
            </h3>
            {!adding && others.length > 0 && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
              >
                <UserPlus size={13} /> Add
              </button>
            )}
          </div>
          {adding ? (
            <>
              <PeoplePicker
                people={others}
                chosen={chosen}
                onChange={setChosen}
              />
              <p className="mt-2 text-[11px] text-muted">
                They can read what is written from now on.
              </p>
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setAdding(false)
                    setChosen([])
                  }}
                >
                  Cancel
                </Button>
                <Button
                  disabled={busy || chosen.length === 0}
                  onClick={() => void add()}
                >
                  Add
                </Button>
              </div>
            </>
          ) : (
            <ul className="max-h-64 space-y-0.5 overflow-y-auto">
              {conversation.people.map(person => (
                <li
                  key={person.userId}
                  className="flex items-center gap-2.5 px-1 py-1.5"
                >
                  <Avatar person={person} className="h-7 w-7 text-[10px]" />
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                    {nameOf(person)}
                    {person.userId === meId && (
                      <span className="ml-1.5 font-normal text-muted">
                        (you)
                      </span>
                    )}
                  </span>
                  {isMine && person.userId !== meId && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Take ${nameOf(person)} out`}
                      onClick={() =>
                        void run(() =>
                          actions.removePerson(conversation.id, person.userId),
                        )
                      }
                      className="rounded-lg p-1.5 text-muted transition hover:bg-coral/10 hover:text-coral disabled:opacity-50"
                    >
                      <X size={13} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {error && <ErrorBanner>{error}</ErrorBanner>}
        <Button
          variant="danger"
          disabled={busy}
          onClick={() => setLeaving(true)}
        >
          <LogOut size={14} /> Leave group
        </Button>
      </div>
      {leaving && (
        <ConfirmModal
          title="Leave this group?"
          message="You can no longer read it. Somebody in it can add you again."
          confirmLabel="Leave group"
          onConfirm={() => void leave()}
          onClose={() => setLeaving(false)}
        />
      )}
    </Modal>
  )
}
