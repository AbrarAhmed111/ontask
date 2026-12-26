import type { MetadataRoute } from 'next'

// What makes OnTask installable, on phones and computers.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'OnTask',
    short_name: 'OnTask',
    description: 'Tasks, goals and projects, for yourself and with your team.',
    start_url: '/workspaces',
    scope: '/',
    display: 'standalone',
    background_color: '#f5f6f1',
    theme_color: '#f5f6f1',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  }
}
