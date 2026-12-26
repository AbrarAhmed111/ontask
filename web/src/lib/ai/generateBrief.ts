import type { SupabaseClient } from '@supabase/supabase-js'
import {
  Brief,
  BriefFacts,
  briefFactsText,
  isQuiet,
  periodWords,
  readBriefFacts,
  ruleBrief,
} from '@/lib/ai/brief'
import { callAiService } from '@/lib/ai/service'

// Two tries of the service, each a model call with fallbacks.
const TIMEOUT_MS = 40_000

export type BriefSource = 'ai' | 'rules'

async function wordBrief(
  facts: BriefFacts,
  start: string,
  end: string,
): Promise<Brief | null> {
  const { text, refs } = briefFactsText(facts)
  const answer = await callAiService<{
    source: 'ai' | 'none'
    headline: string
    summary: string[]
    next: string[]
  }>(
    '/api/brief',
    {
      facts: text,
      refs: refs.shorts(),
      period: periodWords(start, end, facts.today),
      personal: !facts.shared,
      current: facts.state !== null,
    },
    TIMEOUT_MS,
  )
  if (answer?.source !== 'ai') return null
  return {
    headline: answer.headline,
    summary: answer.summary.map(refs.toLasting),
    next: answer.next.map(refs.toLasting),
  }
}

// Writes the summary of a period into workspace_briefs, unless there is one that
// is recent enough or somebody else is writing it: then false. `service` is the
// service role; who may ask is the caller's to check.
export async function generateBrief(
  service: SupabaseClient,
  {
    workspaceId,
    start,
    end,
    maxAge,
    ai,
  }: {
    workspaceId: string
    // Days on the workspace's clock, both included.
    start: string
    end: string
    // Rewrite one that is older, as a Postgres interval.
    maxAge: string
    // The workspace's "AI features" switch.
    ai: boolean
  },
): Promise<boolean> {
  const { data: claimed, error: claimError } = await service.rpc(
    'claim_workspace_brief',
    {
      p_workspace_id: workspaceId,
      p_start: start,
      p_end: end,
      p_max_age: maxAge,
    },
  )
  if (claimError) throw new Error(claimError.message)
  if (!claimed) return false

  const save = async (values: Record<string, unknown>) => {
    const { error } = await service
      .from('workspace_briefs')
      .update({ ...values, claimed_at: null })
      .match({ workspace_id: workspaceId, start_on: start, end_on: end })
    if (error) throw new Error(error.message)
  }
  const { data, error: factsError } = await service.rpc(
    'workspace_brief_facts',
    { p_workspace_id: workspaceId, p_start: start, p_end: end },
  )
  const facts = readBriefFacts(data)
  if (!facts) {
    // Free for the next try.
    await save({}).catch(() => undefined)
    throw new Error(factsError?.message ?? 'There are no facts to write from')
  }
  const worded =
    ai && !isQuiet(facts) ? await wordBrief(facts, start, end) : null
  await save({
    facts,
    brief: worded ?? ruleBrief(facts),
    source: (worded ? 'ai' : 'rules') satisfies BriefSource,
    generated_at: new Date().toISOString(),
    attempts: 0,
  })
  return true
}
