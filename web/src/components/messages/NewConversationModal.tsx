'use client'

import { FormEvent, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { PeoplePicker } from '@/components/messages/PeoplePicker'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import type { useConversations } from '@/hooks/useConversations'
import type { WorkspaceMember } from '@/types/workspace'

// One person is a direct message, more are a group with a name.
export function NewConversationModal({
  people,
  onStart,
  onStarted,
  onClose,
}: {
  // Everybody but oneself.
  people: WorkspaceMember[]
  onStart: ReturnType<typeof useConversations>['start']
  onStarted: (id: string) => void
  onClose: () => void
}) {
  const [chosen, setChosen] = useState<string[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isGroup = chosen.length > 1

  const start = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await onStart(chosen, isGroup ? name.trim() : null)
    setBusy(false)
    if (result.success) onStarted(result.id)
    else setError(result.error)
  }

  return (
    <Modal title="New message" onClose={onClose}>
      <form onSubmit={event => void start(event)} className="space-y-4">
        <PeoplePicker people={people} chosen={chosen} onChange={setChosen} />
        {isGroup && (
          <label className="block text-xs font-semibold text-ink">
            Name of the group
            <input
              value={name}
              onChange={event => setName(event.target.value)}
              maxLength={80}
              className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-xs font-normal text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]"
            />
          </label>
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
