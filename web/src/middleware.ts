import { type NextRequest, NextResponse } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'

export async function middleware(request: NextRequest) {
  // OnTask's local-first dashboard can run without Supabase credentials.
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ) {
    return NextResponse.next()
  }

  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public (public assets)
     * - what the installed app loads by itself, without anybody's session
     * - film/ (the landing page's film)
     */
    '/((?!_next/static|_next/image|favicon.ico|public|sw.js|offline.html|version$|manifest.webmanifest|icons/|film/).*)',
  ],
}
