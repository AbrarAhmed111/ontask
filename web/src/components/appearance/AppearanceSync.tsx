'use client'

import { useEffect } from 'react'
import { watchAppearance } from '@/lib/appearance/appearance'

// Mounted once in the root layout, so every page follows the choice whether or
// not it shows the control.
export function AppearanceSync() {
  useEffect(() => watchAppearance(), [])
  return null
}
