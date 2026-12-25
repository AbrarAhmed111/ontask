import { ProjectPageClient } from '@/components/projects/ProjectPageClient'

export default async function WorkspaceProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return <ProjectPageClient key={projectId} projectId={projectId} />
}
