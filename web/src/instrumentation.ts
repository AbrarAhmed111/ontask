import type { Instrumentation } from 'next'

// Every error a page or an API route did not handle itself.
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env.NODE_ENV !== 'production') return
  // As a block, not an early return: only then does the build leave the code
  // inside, which needs Node, out of the middleware.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { createServiceRoleClient } = await import('@/lib/supabase/service')
    const { recordAppError } = await import('@/lib/errors/appErrors')
    await recordAppError(
      createServiceRoleClient(),
      'server',
      error instanceof Error ? error.message : String(error),
      `${request.method} ${context.routePath}`,
    ).catch(problem => console.error('Recording an error failed:', problem))
  }
}
