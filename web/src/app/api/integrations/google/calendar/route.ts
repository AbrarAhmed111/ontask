import { readCalendar } from '@/lib/integrations/google/api'
import { CALENDAR_SCOPE } from '@/lib/integrations/google/oauth'
import { forSignedIn } from '@/lib/integrations/google/routes'
import { withToken } from '@/lib/integrations/google/withToken'

const MAX_DAYS = 45

// The person's own meetings between two moments. Read from Google each time and
// passed on; nothing is kept.
export const GET = (request: Request) =>
  forSignedIn(async ({ userId, service }) => {
    const params = new URL(request.url).searchParams
    const from = Date.parse(params.get('from') ?? '')
    const to = Date.parse(params.get('to') ?? '')
    if (!(to > from) || to - from > MAX_DAYS * 864e5)
      return { body: { error: 'from and to are required' }, status: 400 }
    return withToken(service, userId, CALENDAR_SCOPE, async token => ({
      meetings: await readCalendar(
        token,
        new Date(from).toISOString(),
        new Date(to).toISOString(),
      ),
    }))
  })
