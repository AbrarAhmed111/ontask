'use client'

import { ReactNode, useState } from 'react'
import {
  Bookmark,
  ChevronDown,
  Lock,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { PriorityFlag } from '@/components/development/DevelopmentBadges'
import { DropdownPanel } from '@/components/ui/DropdownPanel'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { PRIORITIES, PRIORITY_LABELS } from '@/lib/development/tracking'
import { labelDotClass } from '@/lib/tasks/labels'
import {
  ASSIGNED_TO_ME,
  DUE_FILTER_LABELS,
  DueFilter,
  NONE,
  NO_FILTERS,
  SORT_LABELS,
  TaskFilters,
  TaskSort,
  TaskView,
  readFilters,
  sameFilters,
} from '@/lib/tasks/taskFilters'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import type { WorkspaceMember } from '@/types/workspace'

const TRIGGER_CLASS =
  'inline-flex min-h-[30px] max-sm:min-h-10 max-sm:whitespace-nowrap max-sm:rounded-xl items-center gap-1.5 rounded-md border bg-surface px-2.5 py-1 text-xs font-semibold text-ink outline-none transition hover:border-sage focus-visible:border-sage focus-visible:ring-4 focus-visible:ring-sage/15'

// A button that opens a panel under it. Escape and a click outside close it.
function Popover({
  label,
  badge,
  icon,
  active = false,
  align = 'left',
  panelClassName,
  children,
}: {
  label: string
  badge?: number
  icon?: ReactNode
  active?: boolean
  align?: 'left' | 'right'
  panelClassName: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    // On a phone the panel lines up with the whole bar (the nearest `relative`),
    // so one opened near an edge stays on screen.
    <div
      className="sm:relative"
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          close()
        }
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className={`${TRIGGER_CLASS} ${active ? 'border-[var(--ws-accent,#375b4b)]' : 'border-line'}`}
      >
        {icon}
        <span className="max-w-[10rem] truncate">{label}</span>
        {badge ? (
          <span className="grid h-4 min-w-4 place-items-center rounded-full bg-[var(--ws-accent,#375b4b)] px-1 text-[9px] font-bold text-on-accent">
            {badge}
          </span>
        ) : null}
        <ChevronDown size={13} className="shrink-0 text-muted" />
      </button>
      {open && (
        <DropdownPanel
          onClose={close}
          align={align}
          className={`p-1.5 ${panelClassName}`}
        >
          {children(close)}
        </DropdownPanel>
      )}
    </div>
  )
}

function ChoiceMenu({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: { value: string; label: string; icon?: ReactNode }[]
  selected: string[]
  onChange: (selected: string[]) => void
}) {
  return (
    <Popover
      label={label}
      badge={selected.length}
      active={selected.length > 0}
      panelClassName="w-56"
    >
      {() => (
        <div
          role="group"
          aria-label={label}
          className="max-h-64 overflow-y-auto"
        >
          {options.map(option => (
            <label
              key={option.value}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-semibold text-ink hover:bg-slate-100"
            >
              <input
                type="checkbox"
                checked={selected.includes(option.value)}
                onChange={event =>
                  onChange(
                    event.target.checked
                      ? [...selected, option.value]
                      : selected.filter(value => value !== option.value),
                  )
                }
                className="h-3.5 w-3.5 shrink-0 accent-[var(--ws-accent,#375b4b)]"
              />
              {option.icon}
              <span className="min-w-0 truncate">{option.label}</span>
            </label>
          ))}
        </div>
      )}
    </Popover>
  )
}

// Search, filters, sort and saved views for the overview's task lists: the
// queue, the finished tasks and every Goal.
export function TaskFilterBar({
  members,
  isPersonal,
  canManageViews,
  sortable = true,
  children,
}: {
  members: WorkspaceMember[]
  isPersonal: boolean
  // Shared views somebody else saved, too.
  canManageViews: boolean
  // False for a list that keeps its own order.
  sortable?: boolean
  // More controls, before the saved views.
  children?: ReactNode
}) {
  const planning = useTaskPlanning()
  if (!planning) return null
  const { filters, setFilters, labelsToFilter, views, userId } = planning
  const set = (patch: Partial<TaskFilters>) =>
    setFilters({ ...filters, ...patch })

  return (
    <div
      role="search"
      aria-label="Filter tasks"
      className="relative mb-4 flex flex-wrap items-center gap-2"
    >
      <div className="relative w-full sm:w-52">
        <Search
          size={13}
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
        />
        <input
          type="search"
          aria-label="Search tasks"
          value={filters.search}
          maxLength={200}
          onChange={event => set({ search: event.target.value })}
          placeholder="Search tasks"
          className="min-h-[30px] w-full rounded-md border border-line bg-surface max-sm:min-h-10 max-sm:rounded-xl py-1 pl-8 pr-2 text-xs text-ink outline-none transition placeholder:text-muted/70 focus:border-sage focus:ring-4 focus:ring-sage/15"
        />
      </div>

      {/* One row to scroll through on a phone. */}
      <div className="contents max-sm:-mx-4 max-sm:flex max-sm:w-[calc(100%+2rem)] max-sm:gap-2 max-sm:overflow-x-auto max-sm:px-4 max-sm:[&>*]:shrink-0 max-sm:[scrollbar-width:none]">
        {!isPersonal && (
          <ChoiceMenu
            label="Assignee"
            selected={filters.assignees}
            onChange={assignees => set({ assignees })}
            options={[
              { value: ASSIGNED_TO_ME, label: 'Me' },
              { value: NONE, label: 'Unassigned' },
              ...members
                .filter(member => member.userId !== userId)
                .map(member => ({
                  value: member.userId,
                  label: member.fullName || member.email || 'Member',
                })),
            ]}
          />
        )}
        <ChoiceMenu
          label="Priority"
          selected={filters.priorities}
          onChange={priorities =>
            set({ priorities: priorities as TaskFilters['priorities'] })
          }
          options={[
            ...[...PRIORITIES].reverse().map(priority => ({
              value: priority as string,
              label: PRIORITY_LABELS[priority],
              icon: <PriorityFlag priority={priority} />,
            })),
            {
              value: NONE,
              label: 'No priority',
              icon: <PriorityFlag priority={null} />,
            },
          ]}
        />
        {labelsToFilter.length > 0 && (
          <ChoiceMenu
            label="Label"
            // A deleted label left in an open filter is not counted.
            selected={filters.labelIds.filter(id =>
              labelsToFilter.some(label => label.id === id),
            )}
            onChange={labelIds => set({ labelIds })}
            options={labelsToFilter.map(label => ({
              value: label.id,
              label: label.name,
              icon: (
                <span
                  aria-hidden
                  className={`h-2 w-2 shrink-0 rounded-full ${labelDotClass(label.color)}`}
                />
              ),
            }))}
          />
        )}
        <SelectMenu<DueFilter>
          label="Due date filter"
          size="sm"
          value={filters.due}
          options={(Object.keys(DUE_FILTER_LABELS) as DueFilter[]).map(due => ({
            value: due,
            label: DUE_FILTER_LABELS[due],
          }))}
          onChange={due => set({ due })}
          className="w-36 max-sm:[&>button]:min-h-10 max-sm:[&>button]:rounded-xl"
        />
        {sortable && (
          <SelectMenu<TaskSort>
            label="Sort tasks"
            size="sm"
            value={filters.sort}
            options={(Object.keys(SORT_LABELS) as TaskSort[]).map(sort => ({
              value: sort,
              label: `Sort: ${SORT_LABELS[sort]}`,
            }))}
            onChange={sort => set({ sort })}
            className="w-36 max-sm:[&>button]:min-h-10 max-sm:[&>button]:rounded-xl"
          />
        )}
        {children}

        {!sameFilters(filters, NO_FILTERS) && (
          <button
            type="button"
            onClick={() => setFilters(NO_FILTERS)}
            className="inline-flex min-h-[30px] items-center gap-1 rounded-md px-2 text-xs font-semibold text-muted transition hover:bg-slate-100 hover:text-ink"
          >
            <X size={12} /> Clear
          </button>
        )}
        {views.available && (
          <div className="ml-auto">
            <SavedViews
              isPersonal={isPersonal}
              canManageViews={canManageViews}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function SavedViews({
  isPersonal,
  canManageViews,
}: {
  isPersonal: boolean
  canManageViews: boolean
}) {
  const planning = useTaskPlanning()
  const [name, setName] = useState('')
  const [shared, setShared] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!planning) return null
  const { filters, setFilters, views, userId } = planning
  const current = views.views.find(view => sameFilters(view.filters, filters))
  const nothingToSave = sameFilters(filters, NO_FILTERS)
  // Saving under the name of one of your own views replaces it.
  const replaces = views.views.find(
    view =>
      view.createdBy === userId &&
      view.name.toLowerCase() === name.trim().toLowerCase(),
  )

  const run = async (action: Promise<boolean>, done: string) => {
    setBusy(true)
    const ok = await action
    setBusy(false)
    if (ok) showSuccessToast(done)
    else showErrorToast("Couldn't save that. Please try again.")
    return ok
  }
  const save = async () => {
    if (busy || !name.trim() || nothingToSave) return
    const saved = await run(
      replaces
        ? views.updateView(replaces.id, { filters, shared })
        : views.saveView(name, filters, shared),
      replaces ? 'View updated.' : 'View saved.',
    )
    if (saved) {
      setName('')
      setShared(false)
    }
  }

  return (
    <Popover
      label={current?.name ?? 'Saved views'}
      icon={<Bookmark size={13} className="shrink-0 text-muted" />}
      active={Boolean(current)}
      align="right"
      panelClassName="w-72"
    >
      {close => (
        <>
          {views.views.length === 0 ? (
            <p className="px-2.5 py-2 text-[11px] text-muted">
              Choose some filters, then save them here to use again.
            </p>
          ) : (
            <ul className="max-h-56 overflow-y-auto">
              {views.views.map(view => (
                <ViewRow
                  key={view.id}
                  view={view}
                  current={view.id === current?.id}
                  busy={busy}
                  canShare={!isPersonal && view.createdBy === userId}
                  canDelete={view.createdBy === userId || canManageViews}
                  onOpen={() => {
                    setFilters(readFilters(view.filters))
                    close()
                  }}
                  onToggleShared={() =>
                    void run(
                      views.updateView(view.id, { shared: !view.shared }),
                      view.shared
                        ? 'Only you can see this view now.'
                        : 'View shared with the workspace.',
                    )
                  }
                  onDelete={() =>
                    void run(views.deleteView(view.id), 'View deleted.')
                  }
                />
              ))}
            </ul>
          )}
          <form
            onSubmit={event => {
              event.preventDefault()
              void save()
            }}
            className="mt-1 space-y-2 border-t border-line p-2"
          >
            <div className="flex gap-2">
              <input
                aria-label="View name"
                value={name}
                maxLength={40}
                disabled={nothingToSave}
                onChange={event => setName(event.target.value)}
                placeholder={
                  nothingToSave ? 'No filters to save' : 'Name this view'
                }
                className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none transition placeholder:text-muted/70 focus:border-sage focus:ring-4 focus:ring-sage/15 disabled:bg-slate-50"
              />
              <button
                type="submit"
                disabled={busy || nothingToSave || !name.trim()}
                className="shrink-0 rounded-md bg-[var(--ws-accent,#375b4b)] px-3 py-1.5 text-[11px] font-bold text-on-accent transition disabled:cursor-not-allowed disabled:opacity-50"
              >
                {replaces ? 'Replace' : 'Save'}
              </button>
            </div>
            {!isPersonal && !nothingToSave && (
              <label className="flex items-center gap-2 text-[11px] font-semibold text-muted">
                <input
                  type="checkbox"
                  checked={shared}
                  onChange={event => setShared(event.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--ws-accent,#375b4b)]"
                />
                Share with the workspace
              </label>
            )}
          </form>
        </>
      )}
    </Popover>
  )
}

function ViewRow({
  view,
  current,
  busy,
  canShare,
  canDelete,
  onOpen,
  onToggleShared,
  onDelete,
}: {
  view: TaskView
  current: boolean
  busy: boolean
  canShare: boolean
  canDelete: boolean
  onOpen: () => void
  onToggleShared: () => void
  onDelete: () => void
}) {
  const SharedIcon = view.shared ? Users : Lock
  return (
    <li
      className={`flex items-center gap-1 rounded-lg pr-1 hover:bg-slate-100 ${current ? 'bg-slate-100' : ''}`}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-current={current || undefined}
        className="min-w-0 flex-1 truncate px-2.5 py-2 text-left text-xs font-semibold text-ink"
      >
        {view.name}
      </button>
      {canShare ? (
        <button
          type="button"
          disabled={busy}
          onClick={onToggleShared}
          aria-pressed={view.shared}
          aria-label={`Share ${view.name} with the workspace`}
          title={
            view.shared
              ? 'Shared with the workspace. Click to make it private.'
              : 'Only you can see it. Click to share it.'
          }
          className="shrink-0 rounded-md p-1.5 text-muted transition hover:text-ink disabled:opacity-50"
        >
          <SharedIcon size={12} />
        </button>
      ) : (
        view.shared && (
          <span
            title="Shared with the workspace"
            className="shrink-0 p-1.5 text-muted"
          >
            <Users size={12} aria-label="Shared" />
          </span>
        )
      )}
      {canDelete && (
        <button
          type="button"
          disabled={busy}
          onClick={onDelete}
          aria-label={`Delete view ${view.name}`}
          className="shrink-0 rounded-md p-1.5 text-muted transition hover:text-coral disabled:opacity-50"
        >
          <Trash2 size={12} />
        </button>
      )}
    </li>
  )
}
