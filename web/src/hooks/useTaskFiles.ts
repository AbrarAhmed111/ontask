import { useCallback, useEffect, useState } from 'react'
import { onResync } from '@/lib/realtime/onResync'
import { buildStoragePath } from '@/lib/resources'
import { MAX_FILE_BYTES, classifyUploadError } from '@/lib/resourceUploads'
import { createClient } from '@/lib/supabase/client'

const BUCKET = 'workspace-resources'
const LINK_SECONDS = 300

export type TaskFile = {
  id: string
  file_name: string
  file_size: number
  storage_path: string | null
  external_url: string | null
  uploaded_by: string
}

// The files attached to one task. They are files of the workspace too, so they
// are also under Files there.
export function useTaskFiles(
  taskId: string,
  workspaceId: string,
  userId: string | undefined,
) {
  const [files, setFiles] = useState<TaskFile[] | null>(null)
  const [uploading, setUploading] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await createClient()
      .from('workspace_resources')
      .select(
        'id, file_name, file_size, storage_path, external_url, uploaded_by',
      )
      .eq('task_id', taskId)
      .order('created_at')
    if (error) setProblem("Couldn't load the files.")
    else setFiles(data as TaskFile[])
  }, [taskId])

  useEffect(() => {
    void load()
    return onResync(() => void load())
  }, [load])

  const add = async (chosen: File[]) => {
    if (!userId) return
    setProblem(null)
    setUploading(count => count + chosen.length)
    const supabase = createClient()
    await Promise.all(
      chosen.map(async file => {
        const path = buildStoragePath(
          workspaceId,
          crypto.randomUUID(),
          file.name,
        )
        const fail = (reason: string) =>
          setProblem(`${file.name}: ${reason.toLowerCase()}.`)
        try {
          if (file.size > MAX_FILE_BYTES) return fail('Too large (over 50 MB)')
          const bucket = supabase.storage.from(BUCKET)
          const { error } = await bucket.upload(path, file)
          if (error) return fail(classifyUploadError(error))
          const { error: rowError } = await supabase
            .from('workspace_resources')
            .insert({
              workspace_id: workspaceId,
              task_id: taskId,
              uploaded_by: userId,
              file_name: file.name,
              file_type: file.type || 'application/octet-stream',
              file_size: file.size,
              storage_path: path,
            })
          if (rowError) {
            void bucket.remove([path])
            fail("Couldn't save")
          }
        } catch {
          fail('Upload failed')
        } finally {
          setUploading(count => count - 1)
        }
      }),
    )
    await load()
  }

  // Off the task, not deleted: it stays among the workspace's files.
  const detach = async (id: string) => {
    const { data, error } = await createClient()
      .from('workspace_resources')
      .update({ task_id: null })
      .eq('id', id)
      .select('id')
    if (error || !data?.length) setProblem("Couldn't take the file off.")
    else setFiles(current => current?.filter(file => file.id !== id) ?? null)
  }

  const linkTo = async (file: TaskFile) => {
    if (file.external_url) return file.external_url
    const { data } = await createClient()
      .storage.from(BUCKET)
      .createSignedUrl(file.storage_path ?? '', LINK_SECONDS)
    return data?.signedUrl ?? null
  }

  return { files, uploading, problem, add, detach, linkTo }
}
