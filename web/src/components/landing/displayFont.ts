import { Gabarito } from 'next/font/google'

// The headings of the landing page and of the sign-in dialog, which is drawn
// outside of the page and has to bring the font itself.
export const displayFont = Gabarito({
  subsets: ['latin'],
  weight: ['500', '700'],
  variable: '--font-display',
})
