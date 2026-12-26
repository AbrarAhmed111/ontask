'use client'

import { FormEvent, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { PeoplePicker } from '@/components/messages/PeoplePicker'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'

const field =
  'mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-xs font-normal text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]'

// One person is a direct message, more are a group with a name. A client starts
// no groups: they write to the people of their project.
export function NewConversationModal({
  onStarted,
  onClose,
}: {
  onStarted: (id: string) => void
  onClose: () => void
}) {
  const { people, actions, isClient } = useChatHere()
  const [chosen, setChosen] = useState<string[]>([])
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [asGroup, setAsGroup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isGroup = !isClient && (asGroup || chosen.length > 1)
  const withClients = people.some(
    p => p.kind === 'client' && chosen.includes(p.userId),
  )

  const start = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const result = isGroup
      ? await actions.startGroup(name.trim(), chosen, description.trim())
      : await actions.startDirect(chosen[0])
    setBusy(false)
    if (result.success) onStarted(result.id)
    else setError(result.error)
  }

  return (
    <Modal title="New message" onClose={onClose}>
      <form onSubmit={event => void start(event)} className="space-y-4">
        <PeoplePicker
          people={people}
          chosen={chosen}
          onChange={next =>
            // One at a time for a client.
            setChosen(isClient ? next.slice(-1) : next)
          }
        />
        {!isClient && chosen.length === 1 && (
          <label className="flex items-center gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={asGroup}
              onChange={event => setAsGroup(event.target.checked)}
              className="h-4 w-4 accent-[var(--ws-accent,#375b4b)]"
            />
            Start a group, to add more people later
          </label>
        )}
        {isGroup && (
          <>
            <label className="block text-xs font-semibold text-ink">
              Name of the group
              <input
                value={name}
                onChange={event => setName(event.target.value)}
                maxLength={80}
                className={field}
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              What it is for{' '}
              <span className="font-normal text-muted">(optional)</span>
              <input
                value={description}
                onChange={event => setDescription(event.target.value)}
                maxLength={500}
                className={field}
              />
            </label>
            {withClients && (
              <p className="rounded-lg bg-sky-50 px-3 py-2 text-[11px] leading-4 text-sky-800">
                Clients in this group read everything that is written in it, and
                see who else is in it.
              </p>
            )}
          </>
        )}
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={busy || chosen.length === 0 || (isGroup && !name.trim())}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {isGroup ? 'Start group' : 'Write'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
