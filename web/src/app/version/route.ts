// Which version of OnTask the server has, for an app that stays open for days
// (src/lib/navigation/checkVersion.ts).
export const dynamic = 'force-static'

export const GET = () => new Response(process.env.APP_VERSION ?? '')
