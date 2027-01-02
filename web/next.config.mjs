const isDev = process.env.NODE_ENV === 'development'
// Read, files and live changes come from here.
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const live = supabase.replace(/^http/, 'ws')

// What a page of OnTask may load and where it may be shown. Scripts inside the
// page stay allowed: Next.js writes them into every page, and the one-time
// numbers that would tell them apart rule out pages built ahead of time.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://accounts.google.com https://apis.google.com`,
  "style-src 'self' 'unsafe-inline' https://accounts.google.com",
  // Pictures of link previews and of people come from anywhere.
  // Supabase's own address is only needed where it is not https, as on a laptop.
  `img-src 'self' data: blob: https: ${supabase}`,
  "font-src 'self' data:",
  `media-src 'self' blob: ${supabase}`,
  `connect-src 'self' ${supabase} ${live} https://accounts.google.com https://apis.google.com${isDev ? ' ws:' : ''}`,
  `frame-src 'self' blob: ${supabase} https://accounts.google.com https://docs.google.com https://drive.google.com https://content.googleapis.com`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=31536000; includeSubDomains',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), geolocation=(), payment=(), usb=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The browser tests build into a folder of their own (e2e/app.mjs).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  poweredByHeader: false,
  // Lets an app that stays open notice an update (src/app/version).
  env: { APP_VERSION: process.env.VERCEL_GIT_COMMIT_SHA ?? '' },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },
  experimental: {
    // How long the app reuses a page it has fetched, in seconds. The pages
    // carry no data besides a workspace's name and colour: the browser reads the
    // rest itself, so an older one shows nothing out of date.
    staleTimes: { dynamic: 300, static: 3600 },
  },
  images: {
    // This allows Next.js to serve images from the local 'public' folder
    // You can also specify external domains if needed
    // domains: ['your-external-domain.com'],
    unoptimized: false, // Set to true if you want to skip image optimization
  },
}

export default nextConfig
