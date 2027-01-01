import '../assets/css/globals.css' // CSS is now included here
import { Toaster } from 'react-hot-toast'
import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import { ReactNode } from 'react'
import { AppBridge } from '@/components/alerts/AppBridge'
import { OfflineNotice } from '@/components/alerts/OfflineNotice'
import { AppearanceSync } from '@/components/appearance/AppearanceSync'
import { CookieNotice } from '@/components/cookies/CookieNotice'
import { ErrorReporter } from '@/components/errors/ErrorReporter'
import { NavigationProgress } from '@/components/navigation/NavigationProgress'
import { StartScreen } from '@/components/start/StartScreen'
import { APPEARANCE_SCRIPT } from '@/lib/appearance/appearance'
import { ReduxProvider } from '@/lib/redux/ReduxProvider'
import { START_SCRIPT, startImages } from '@/lib/startScreen'

// Served by OnTask itself: asking Google for it held back the first paint of
// every opening, and there was none without a connection.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })

export const metadata: Metadata = {
  title: 'OnTask',
  description: 'Tasks, goals and projects, for yourself and with your team.',
  applicationName: 'OnTask',
  appleWebApp: {
    title: 'OnTask',
    statusBarStyle: 'default',
    startupImage: startImages,
  },
  // Next only writes the name without `apple-`; an iPhone shows the start
  // pictures with this one.
  other: { 'apple-mobile-web-app-capable': 'yes' },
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
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: START_SCRIPT }} />
      </head>
      <body suppressHydrationWarning className="antialiased">
        <StartScreen />
        <AppearanceSync />
        <AppBridge />
        <ErrorReporter />
        <NavigationProgress />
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
