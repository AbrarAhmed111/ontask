import '../assets/css/globals.css' // CSS is now included here
import { Toaster } from 'react-hot-toast'
import type { Metadata, Viewport } from 'next'
import { ReactNode } from 'react'
import { AppBridge } from '@/components/alerts/AppBridge'
import { OfflineNotice } from '@/components/alerts/OfflineNotice'
import { AppearanceSync } from '@/components/appearance/AppearanceSync'
import { CookieNotice } from '@/components/cookies/CookieNotice'
import { APPEARANCE_SCRIPT } from '@/lib/appearance/appearance'
import { ReduxProvider } from '@/lib/redux/ReduxProvider'

export const metadata: Metadata = {
  title: 'OnTask',
  description: 'Tasks, goals and projects, for yourself and with your team.',
  applicationName: 'OnTask',
  appleWebApp: { title: 'OnTask', statusBarStyle: 'default' },
  icons: {
    icon: '/favicon.ico',
    apple: '/icons/apple-touch-icon.png',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Up to the edges of an iPhone. What sits at an edge keeps clear of the notch
  // and the home bar with env(safe-area-inset-*).
  viewportFit: 'cover',
  themeColor: '#f5f6f1',
}

type RootLayoutProps = {
  children: ReactNode
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    // The script adds the `dark` class before React starts, so the server and
    // the browser can differ on it.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
      </head>
      <body suppressHydrationWarning className="antialiased">
        <AppearanceSync />
        <AppBridge />
        <ReduxProvider>
          <Toaster
            position="bottom-right"
            reverseOrder={false}
            // Above the round button of the messages.
            containerStyle={{ bottom: 'var(--toast-bottom)' }}
          />
          {children}
          <CookieNotice />
          <OfflineNotice />
        </ReduxProvider>
      </body>
    </html>
  )
}
