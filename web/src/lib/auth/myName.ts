import { createClient } from '@/lib/supabase/client'

export const MY_NAME_MAX = 80

const NOT_SAVED = "Couldn't save your name. Try again."

// Changes the signed-in person's name in the two places it is read from: their
// profile (what everybody else and the database see), and their account's
// metadata (AuthUser, see toAuthUser). There it is `display_name` and not
// `full_name`, which signing in with Google overwrites with Google's.
export async function saveMyName(
  userId: string,
  name: string,
): Promise<{ success: true } | { success: false; error: string }> {
  const fullName = name.trim()
  if (!fullName) return { success: false, error: 'Write a name first.' }
  const supabase = createClient()
  const { data, error } = await supabase
    .from('profiles')
    .update({ full_name: fullName })
    .eq('id', userId)
    .select('id')
  // A row that row-level security leaves out is no error, just no rows.
  if (error || !data?.length) return { success: false, error: NOT_SAVED }
  const { error: accountError } = await supabase.auth.updateUser({
    data: { display_name: fullName },
  })
  if (accountError) return { success: false, error: NOT_SAVED }
  return { success: true }
}
