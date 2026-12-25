import { googleStatus } from '@/lib/integrations/google/connection'
import { forSignedIn } from '@/lib/integrations/google/routes'

// Whether Google is set up here, and this person's connection.
export const GET = () =>
  forSignedIn(async ({ userId, service }) => ({
    body: await googleStatus(service, userId),
  }))
