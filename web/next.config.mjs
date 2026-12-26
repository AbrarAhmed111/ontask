/** @type {import('next').NextConfig} */
const nextConfig = {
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
