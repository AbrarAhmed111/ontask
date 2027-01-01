import { createClient } from '@/lib/supabase/client'
import { ACCESS_LOST, accessErrorMessage } from '@/lib/access'

// Deletes one row, or some together, and says what came of it. Row-level security does not answer
// a delete it refuses with an error: the row is simply still there. One that
// somebody else deleted a moment ago is neither deleted here nor a problem.
export async function deleteRow(
  table: string,
  ids: string | string[],
  failed: string,
): Promise<{ deleted: boolean; problem: string | null }> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from(table)
    .delete()
    .in('id', [ids].flat())
    .select('id')
  if (error)
    return { deleted: false, problem: accessErrorMessage(error, failed) }
  if (data?.length) return { deleted: true, problem: null }
  const { data: still } = await supabase
    .from(table)
    .select('id')
    .in('id', [ids].flat())
  return { deleted: false, problem: still?.length ? ACCESS_LOST : null }
}
