'use client'

import { useEffect, useState } from 'react'
import { HardDrive, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import {
  DRIVE_AVAILABLE,
  DriveFile,
  pickFromDrive,
  preparePicker,
} from '@/lib/google/drivePicker'
import { showErrorToast, showSuccessToast } from '@/lib/toast'

// Opens Google's file picker and lists what was chosen. Not there at all when
// OnTask has not been set up for Google Drive.
export function DriveButton({
  className,
  onPicked,
}: {
  className?: string
  onPicked: (files: DriveFile[]) => Promise<{ ok: boolean }>
}) {
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // A failure shows when the button is pressed.
    if (DRIVE_AVAILABLE) void preparePicker().catch(() => undefined)
  }, [])
  if (!DRIVE_AVAILABLE) return null

  const pick = async () => {
    setBusy(true)
    try {
      const files = await pickFromDrive()
      if (files.length === 0) return
      const { ok } = await onPicked(files)
      if (!ok) showErrorToast("Couldn't add the files from Google Drive.")
      else
        showSuccessToast(
          files.length === 1
            ? `${files[0].name} added.`
            : `${files.length} files added.`,
        )
    } catch (error) {
      console.error('Google Drive picker:', error)
      showErrorToast("Couldn't open Google Drive. Allow pop-ups and try again.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      type="button"
      variant="secondary"
      className={className}
      disabled={busy}
      title="Google Drive decides who can open the files you add."
      onClick={() => void pick()}
    >
      {busy ? (
        <Loader2 size={14} className="animate-spin" />
      ) : (
        <HardDrive size={14} />
      )}{' '}
      Google Drive
    </Button>
  )
}
