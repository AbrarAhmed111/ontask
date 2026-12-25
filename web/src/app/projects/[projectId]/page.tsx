import { ClientProjectPage } from '@/components/projects/ClientProjectPage'

// A project as its client sees it. Outside /workspaces, because a client is in
// none.
export default async function SharedProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return <ClientProjectPage key={projectId} projectId={projectId} />
}
