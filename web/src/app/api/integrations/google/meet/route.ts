import { createMeetLink } from '@/lib/integrations/google/api'
import { MEET_SCOPE } from '@/lib/integrations/google/oauth'
import { forSignedIn } from '@/lib/integrations/google/routes'
import { withToken } from '@/lib/integrations/google/withToken'

// A new Google Meet link of the person's own. Putting it on an event is a
// separate step, which the database checks.
export const POST = () =>
  forSignedIn(({ userId, service }) =>
    withToken(service, userId, MEET_SCOPE, async token => ({
      url: await createMeetLink(token),
    })),
  )
