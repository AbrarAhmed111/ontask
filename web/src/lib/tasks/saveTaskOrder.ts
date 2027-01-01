import { createClient } from '@/lib/supabase/client'

// Saves the order of a whole list in one request. False when it did not work.
export async function saveTaskOrder(taskIds: string[]): Promise<boolean> {
  const { error } = await createClient().rpc('save_task_order', {
    p_task_ids: taskIds,
  })
  return !error
}
