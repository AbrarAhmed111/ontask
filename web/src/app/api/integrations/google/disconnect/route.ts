import { disconnect } from '@/lib/integrations/google/connection'
import { forSignedIn } from '@/lib/integrations/google/routes'

export const POST = () =>
  forSignedIn(async ({ userId, service }) => {
    await disconnect(service, userId)
    return { body: { success: true } }
  })
