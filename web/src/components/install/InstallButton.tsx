'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useInstall } from '@/hooks/useInstall'
import { askToInstall } from '@/lib/alerts/install'

const STEPS = {
  apple: [
    'Open this page in Safari.',
    'Tap the Share button.',
    'Tap “Add to Home Screen”, then “Add”.',
  ],
  'by-menu': [
    'Open your browser’s menu.',
    'Choose “Install OnTask”, “Install app” or “Add to Home Screen”.',
    'If it isn’t there, open OnTask in Chrome or Edge. It may also be installed already.',
  ],
}

// Installs where the browser can ask, and says how where it can't. Nothing when
// this is the installed app.
export function InstallButton({ className = '' }: { className?: string }) {
  const install = useInstall()
  const [showSteps, setShowSteps] = useState(false)

  if (install === 'installed') return null
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          if (install === 'offered') void askToInstall()
          else setShowSteps(true)
        }}
      >
        <Download size={16} aria-hidden /> Install OnTask
      </button>
      {showSteps && (
        <Modal title="Install OnTask" onClose={() => setShowSteps(false)}>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-ink">
            {STEPS[install === 'apple' ? 'apple' : 'by-menu'].map(step => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </Modal>
      )}
    </>
  )
}
