import { ReactNode, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Eye,
  Flag,
  ListTodo,
  OctagonAlert,
  RefreshCw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import { NamedLink, ReferencedText } from '@/components/ai/ReferencedText'
import { Skeleton } from '@/components/ui/Skeleton'
import type { BriefView } from '@/hooks/useWorkspaceBrief'
import { Attention, attentionOf, briefNames } from '@/lib/ai/brief'
import type { Named, NamedKind } from '@/lib/ai/references'
import { listed } from '@/lib/ai/words'
import { timeAgo } from '@/lib/time'

const SHOWN = 5

const TONES: Record<Attention['tone'], { icon: typeof Eye; color: string }> = {
  late: { icon: TriangleAlert, color: 'text-coral' },
  blocked: { icon: OctagonAlert, color: 'text-coral' },
  watch: { icon: Eye, color: 'text-amber-700' },
}

// The first few, and the rest on request. On paper: all of them.
function FirstFew({ items }: { items: ReactNode[] }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <ul className="space-y-2">
        {items.map((item, index) => (
          <li
            key={index}
            className={`flex items-start gap-2 text-xs leading-5 text-ink ${!all && index >= SHOWN ? 'hidden print:flex' : ''}`}
          >
            {item}
          </li>
        ))}
      </ul>
      {items.length > SHOWN && (
        <button
          type="button"
          data-print-hide
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="mt-2 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] hover:underline"
        >
          {all ? 'Show fewer' : `Show ${items.length - SHOWN} more`}
        </button>
      )}
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-[10px] font-bold uppercase tracking-[0.1em] text-muted">
        {title}
      </h4>
      {children}
    </div>
  )
}

// How the period went, what needs attention now and what to do next. The words
// come from the AI, or from fixed sentences; the lists never do.
export function SummaryCard({
  view,
  busy,
  failed,
  // Whether asking again can give something new.
  onRefresh,
  base,
}: {
  view: BriefView | null
  busy: boolean
  failed: boolean
  onRefresh?: () => void
  // The workspace's path.
  base: string
}) {
  const names = useMemo(() => (view ? briefNames(view.facts) : []), [view])
  const attention = useMemo(() => (view ? attentionOf(view.facts) : []), [view])
  const find = (kind: NamedKind, id: string): Named | undefined =>
    names.find(named => named.kind === kind && named.id === id)

  const facts = view?.facts
  const done = facts
    ? [
        ...facts.finished_projects.map(p => ({
          icon: Flag,
          named: find('project', p.id),
          by: [] as string[],
        })),
        ...facts.finished_goals.map(g => ({
          icon: Flag,
          named: find('goal', g.id),
          by: [] as string[],
        })),
        ...facts.finished_tasks.map(t => ({
          icon: CheckCircle2,
          named: find('task', t.id),
          by: facts.shared ? t.people : [],
        })),
      ]
    : []
  const more = facts ? facts.finished_count - facts.finished_tasks.length : 0
  const people = (ids: string[]) =>
    listed(ids.flatMap(id => find('person', id)?.name ?? []))

  return (
    <section
      aria-label="Summary"
      aria-busy={busy}
      className="rounded-2xl border border-line bg-panel p-4 shadow-sm sm:p-5"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
          <Sparkles size={15} className="text-violet-600" aria-hidden /> Summary
          {view?.source === 'ai' && (
            <span
              title="Written by AI from the figures of this workspace"
              className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700"
            >
              AI
            </span>
          )}
        </h3>
        <div className="flex items-center gap-3 text-[11px] text-muted">
          {view && !busy && (
            <time dateTime={view.generatedAt}>
              Written {timeAgo(view.generatedAt)}
            </time>
          )}
          {busy && <span role="status">Writing…</span>}
          {onRefresh && (
            <button
              type="button"
              data-print-hide
              disabled={busy}
              onClick={onRefresh}
              className="inline-flex items-center gap-1 font-semibold text-[var(--ws-accent,#375b4b)] hover:underline disabled:opacity-50"
            >
              <RefreshCw size={12} className={busy ? 'animate-spin' : ''} />
              Update
            </button>
          )}
        </div>
      </div>

      {failed && (
        <p role="alert" className="mb-2 text-xs text-coral">
          {view
            ? 'Couldn’t update the summary. This is the last one.'
            : 'Couldn’t write the summary. Try again in a moment.'}
        </p>
      )}
      {!view || !facts ? (
        !failed && (
          <div className="space-y-2.5">
            <Skeleton className="h-6 w-2/3 rounded-lg" />
            <Skeleton className="h-4 w-full rounded-lg" />
            <Skeleton className="h-4 w-4/5 rounded-lg" />
          </div>
        )
      ) : (
        <>
          <p className="text-lg font-bold leading-7 tracking-tight text-ink">
            {view.brief.headline}
          </p>
          <p className="mt-1.5 max-w-3xl text-sm leading-6 text-ink">
            {view.brief.summary.map((sentence, index) => (
              <span key={index}>
                {index > 0 && ' '}
                <ReferencedText text={sentence} names={names} base={base} />
              </span>
            ))}
          </p>
          {attention.length + view.brief.next.length + done.length > 0 && (
            <div className="mt-4 grid gap-5 border-t border-line/70 pt-4 sm:grid-cols-2 lg:grid-cols-3">
              {attention.length > 0 && (
                <Section title="Needs attention">
                  <FirstFew
                    items={attention.map(item => {
                      const { icon: Icon, color } = TONES[item.tone]
                      const named = find(item.kind, item.id)
                      const who = people(item.people)
                      return (
                        <>
                          <Icon
                            size={13}
                            aria-hidden
                            className={`mt-1 shrink-0 ${color}`}
                          />
                          <span className="min-w-0 break-words">
                            {named && <NamedLink named={named} base={base} />}
                            <span className="block text-[11px] leading-4 text-muted">
                              {[item.what, who].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                        </>
                      )
                    })}
                  />
                </Section>
              )}
              {view.brief.next.length > 0 && (
                <Section title="Next">
                  <FirstFew
                    items={view.brief.next.map((step, index) => (
                      <>
                        <ListTodo
                          size={13}
                          aria-hidden
                          className="mt-1 shrink-0 text-[var(--ws-accent,#375b4b)]"
                        />
                        <span key={index} className="min-w-0 break-words">
                          <ReferencedText
                            text={step}
                            names={names}
                            base={base}
                          />
                        </span>
                      </>
                    ))}
                  />
                </Section>
              )}
              {done.length > 0 && (
                <Section title="Done">
                  <FirstFew
                    items={[
                      ...done.map(({ icon: Icon, named, by }) => (
                        <>
                          <Icon
                            size={13}
                            aria-hidden
                            className="mt-1 shrink-0 text-emerald-700"
                          />
                          <span className="min-w-0 break-words">
                            {named && <NamedLink named={named} base={base} />}
                            {people(by) && (
                              <span className="text-[11px] text-muted">
                                {' '}
                                · {people(by)}
                              </span>
                            )}
                          </span>
                        </>
                      )),
                      ...(more > 0
                        ? [
                            <span key="more" className="text-muted">
                              and {more} more
                            </span>,
                          ]
                        : []),
                    ]}
                  />
                </Section>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
