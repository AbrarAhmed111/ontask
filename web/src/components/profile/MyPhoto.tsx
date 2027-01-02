'use client'

import { ChangeEvent, ReactNode, useRef, useState } from 'react'
import { Camera, Loader2, Trash2 } from 'lucide-react'
import { MoreMenu } from '@/components/ui/MoreMenu'
import type { saveMyPhoto } from '@/lib/auth/myPhoto'
import { showErrorToast, showSuccessToast } from '@/lib/toast'

// My own photo in my profile, with a button to change it. `children` is the
// picture itself.
export function MyPhoto({
  hasPhoto,
  onSave,
  children,
}: {
  hasPhoto: boolean
  onSave: (file: File | null) => ReturnType<typeof saveMyPhoto>
  children: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const [isSaving, setIsSaving] = useState(false)
  const save = async (file: File | null) => {
    setIsSaving(true)
    const result = await onSave(file)
    setIsSaving(false)
    if (result.success)
      showSuccessToast(file ? 'Photo saved.' : 'Photo removed.')
    else showErrorToast(result.error)
  }
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // So that the same file can be chosen again.
    event.target.value = ''
    if (file) void save(file)
  }
  const open = () => input.current?.click()
  const badge =
    'rounded-full border border-line bg-surface shadow-sm max-sm:h-9 max-sm:w-9 h-8 w-8'
  return (
    <div className="relative shrink-0">
      {children}
      <div className="absolute -bottom-1.5 -right-1.5">
        {isSaving ? (
          <span
            role="status"
            aria-label="Saving your photo"
            className={`grid place-items-center text-muted ${badge}`}
          >
            <Loader2 size={14} className="animate-spin" />
          </span>
        ) : hasPhoto ? (
          <MoreMenu
            label="Change your photo"
            icon={Camera}
            className={badge}
            items={[
              { label: 'Choose another', icon: Camera, onClick: open },
              {
                label: 'Remove photo',
                icon: Trash2,
                isDanger: true,
                onClick: () => void save(null),
              },
            ]}
          />
        ) : (
          <button
            type="button"
            aria-label="Add your photo"
            title="Add your photo"
            onClick={open}
            className={`grid place-items-center text-muted transition hover:text-ink ${badge}`}
          >
            <Camera size={14} />
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label="Your photo"
        onChange={choose}
        className="hidden"
      />
    </div>
  )
}
