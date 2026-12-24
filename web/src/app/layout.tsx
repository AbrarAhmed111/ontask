import '../assets/css/globals.css' // CSS is now included here
import { Toaster } from 'react-hot-toast'
import { ReactNode } from 'react'
import { AppearanceSync } from '@/components/appearance/AppearanceSync'
import { APPEARANCE_SCRIPT } from '@/lib/appearance/appearance'
import { ReduxProvider } from '@/lib/redux/ReduxProvider'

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
        <ReduxProvider>
          <Toaster position="bottom-right" reverseOrder={false} />
          {children}
        </ReduxProvider>
      </body>
    </html>
  )
}
