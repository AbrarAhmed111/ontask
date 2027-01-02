'use client'

import { FormEvent, useState } from 'react'
import { Crown, Loader2, Pencil, UserPlus, Users } from 'lucide-react'
import { personName } from '@/components/planning/PeopleOnTask'
import { PersonButton } from '@/components/profile/ProfileContext'
import { Skeleton } from '@/components/ui/Skeleton'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import { PreferenceToggle } from '@/components/ui/PreferenceToggle'
import { SelectMenu } from '@/components/ui/SelectMenu'
import type { Outcome, Projects } from '@/hooks/useProjects'
import type { Workload } from '@/lib/projects/projects'
import { showErrorToast } from '@/lib/toast'
import type { ProjectMember, WorkspaceMember } from '@/types/workspace'

// Puts somebody from the workspace on the project, or changes their part.
function PersonModal({
  person,
  candidates,
  onSave,
  onRemove,
  onClose,
}: {
  // Already on it; otherwise one is chosen from the candidates.
  person?: ProjectMember
  candidates: WorkspaceMember[]
  onSave: (
    userId: string,
    part: { role: string | null; isLead: boolean },
  ) => Promise<Outcome>
  onRemove?: (userId: string) => Promise<Outcome>
  onClose: () => void
}) {
  const [userId, setUserId] = useState(person?.userId ?? '')
  const [role, setRole] = useState(person?.role ?? '')
  const [isLead, setIsLead] = useState(person?.isLead ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (act: () => Promise<Outcome>) => {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await act()
    setBusy(false)
    if (result.success) onClose()
    else setError(result.error)
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (userId)
      void run(() => onSave(userId, { role: role.trim() || null, isLead }))
  }

  return (
    <Modal
      title={
        person
          ? personName(candidates.find(c => c.userId === person.userId))
          : 'Add somebody'
      }
      onClose={onClose}
    >
      <form onSubmit={save} className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        {!person && (
          <div>
            <p className="mb-2 text-xs font-semibold text-muted">Who</p>
            <SelectMenu
              label="Who"
              value={userId}
              placeholder="Choose a member…"
              options={candidates.map(candidate => ({
                value: candidate.userId,
                label: personName(candidate),
                description: candidate.jobTitle ?? undefined,
              }))}
              onChange={setUserId}
            />
          </div>
        )}
        <label className="block text-xs font-semibold text-muted">
          Role in this project
          <input
            value={role}
            maxLength={60}
            onChange={event => setRole(event.target.value)}
            placeholder="e.g. Design (optional)"
            className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
        </label>
        <PreferenceToggle
          icon={Crown}
          title="Leads the project"
          description="Can change the project and who is on it. There is one lead: this replaces whoever it is now."
          checked={isLead}
          onChange={setIsLead}
        />
        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          {person && onRemove && (
            <Button
              variant="danger"
              className="mr-auto"
              disabled={busy}
              onClick={() => void run(() => onRemove(person.userId))}
            >
              Take off
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !userId}>
            {busy && <Loader2 size={14} className="animate-spin" />}
            {person ? 'Save' : 'Add'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

const tasks = (count: number) => `${count} ${count === 1 ? 'task' : 'tasks'}`

function loadText(load: Workload | undefined) {
  if (!load || load.open + load.done === 0) return 'No tasks here'
  return load.open === 0 ? `${tasks(load.done)} done` : `${load.open} open`
}

// Who is on the project, their part in it and how much each still has to do.
export function ProjectPeople({
  projectId,
  on,
  members,
  workload,
  userId,
  manage,
  setMember,
  removeMember,
}: {
  projectId: string
  on: ProjectMember[]
  members: WorkspaceMember[]
  // Null until the tasks are here.
  workload: Workload[] | null
  userId: string
  manage: boolean
} & Pick<Projects, 'setMember' | 'removeMember'>) {
  const [open, setOpen] = useState<ProjectMember | 'new' | null>(null)
  const free = members.filter(
    member => !on.some(person => person.userId === member.userId),
  )
  const ordered = [...on].sort((a, b) => Number(b.isLead) - Number(a.isLead))
  // Doing tasks here without being on the project.
  const others = (workload ?? []).filter(
    load => load.open > 0 && !on.some(person => person.userId === load.userId),
  )

  return (
    <SettingsCard
      icon={Users}
      title="People"
      action={
        manage && free.length > 0 ? (
          <Button
            variant="secondary"
            className="px-3 py-1.5"
            onClick={() => setOpen('new')}
          >
            <UserPlus size={13} /> Add
          </Button>
        ) : undefined
      }
    >
      <ul className="divide-y divide-line/70 px-5">
        {ordered.map(person => {
          const member = members.find(m => m.userId === person.userId)
          const load = workload?.find(l => l.userId === person.userId)
          return (
            <li key={person.userId} className="flex items-center gap-3 py-3">
              <PersonButton
                userId={member?.userId}
                name={personName(member)}
                className="shrink-0 rounded-full"
              >
                <Avatar person={member ?? {}} className="h-8 w-8 text-xs" />
              </PersonButton>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <PersonButton
                    userId={member?.userId}
                    name={personName(member)}
                    className="truncate"
                  >
                    {personName(member)}
                  </PersonButton>
                  {person.isLead && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--ws-accent-soft,#e9f0ec)] px-2 py-0.5 text-tiny font-bold text-[var(--ws-accent,#375b4b)]">
                      <Crown size={10} aria-hidden /> Lead
                    </span>
                  )}
                </p>
                {(person.role || member?.jobTitle) && (
                  <p className="truncate text-detail text-muted">
                    {person.role || member?.jobTitle}
                  </p>
                )}
              </div>
              <span className="shrink-0 text-right text-detail text-muted">
                {workload ? loadText(load) : <Skeleton className="h-3 w-12" />}
                {load && load.overdue > 0 && (
                  <span className="block font-semibold text-coral">
                    {load.overdue} overdue
                  </span>
                )}
              </span>
              {manage && (
                <button
                  type="button"
                  aria-label={`Change the part of ${personName(member)}`}
                  title="Change"
                  onClick={() => setOpen(person)}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
                >
                  <Pencil size={13} />
                </button>
              )}
              {!manage && person.userId === userId && (
                <Button
                  variant="ghost"
                  className="px-2 py-1"
                  onClick={() =>
                    void removeMember(projectId, userId).then(result => {
                      if (!result.success) showErrorToast(result.error)
                    })
                  }
                >
                  Leave
                </Button>
              )}
            </li>
          )
        })}
        {on.length === 0 && (
          <li className="py-6 text-center text-detail text-muted">
            Nobody is on this project yet.
          </li>
        )}
      </ul>
      {others.length > 0 && (
        <p className="border-t border-line/70 px-5 py-3 text-detail leading-5 text-muted">
          Also open here:{' '}
          {others
            .map(load =>
              load.userId === null
                ? `${tasks(load.open)} nobody is on`
                : `${personName(members.find(m => m.userId === load.userId))} (${load.open})`,
            )
            .join(', ')}
        </p>
      )}
      {open && (
        <PersonModal
          person={open === 'new' ? undefined : open}
          candidates={open === 'new' ? free : members}
          onSave={(id, part) => setMember(projectId, id, part)}
          onRemove={id => removeMember(projectId, id)}
          onClose={() => setOpen(null)}
        />
      )}
    </SettingsCard>
  )
}
