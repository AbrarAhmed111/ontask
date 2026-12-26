'use client'

import { useRef, useState } from 'react'
import { Check, ChevronDown, Volume2, VolumeX } from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { FloatingPanel } from '@/components/messages/FloatingPanel'
import { PresenceDot } from '@/components/messages/PresenceIndicator'
import { chatSoundEnabled, setChatSoundEnabled } from '@/lib/messages/chatSound'
import {
  PRESENCE_LABEL,
  PresenceChoice,
  isDoNotDisturb,
  presenceOf,
} from '@/lib/messages/presence'
import { clockTime } from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

const inMinutes = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toISOString()
const tomorrow = () => {
  const at = new Date()
  at.setDate(at.getDate() + 1)
  at.setHours(8, 0, 0, 0)
  return at.toISOString()
}

const CHOICES: {
  id: string
  label: string
  hint?: string
  choice: PresenceChoice
  until?: () => string
}[] = [
  { id: 'auto', label: 'Online', hint: 'Away when idle', choice: 'auto' },
  { id: 'away', label: 'Away', choice: 'away' },
  { id: 'dnd', label: 'Do not disturb', choice: 'dnd' },
  {
    id: 'dnd-60',
    label: 'Do not disturb for an hour',
    choice: 'dnd',
    until: () => inMinutes(60),
  },
  {
    id: 'dnd-day',
    label: 'Do not disturb until tomorrow',
    hint: '8:00 AM',
    choice: 'dnd',
    until: tomorrow,
  },
]

// How somebody shows up to the others, and whether messages ring here.
export function StatusMenu() {
  const { presence } = useChatHere()
  const [open, setOpen] = useState(false)
  const [sound, setSound] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const { mine, now, quiet } = presence
  const state = presenceOf(mine, now)
  // This page is open, so its owner is there.
  const shown = state === 'offline' ? 'online' : state
  const until =
    mine && isDoNotDisturb(mine, now) && mine.dnd_until
      ? ` until ${clockTime(mine.dnd_until)}`
      : ''
  const current = quiet
    ? until
      ? null
      : 'dnd'
    : mine?.choice === 'away'
      ? 'away'
      : 'auto'

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Your status"
        onClick={() => {
          setSound(chatSoundEnabled())
          setOpen(true)
        }}
        className="flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-[11px] text-muted transition hover:bg-slate-100 hover:text-ink"
      >
        <PresenceDot state={shown} />
        <span className="truncate">
          {PRESENCE_LABEL[shown]}
          {until}
        </span>
        <ChevronDown size={11} className="shrink-0" />
      </button>
      {open && (
        <FloatingPanel
          anchor={button}
          onClose={() => setOpen(false)}
          className="w-60"
        >
          <div role="menu" className="p-1">
            {CHOICES.map(({ id, label, hint, choice, until: end }) => (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={current === id}
                onClick={() => {
                  setOpen(false)
                  void presence.setChoice(choice, end?.() ?? null).then(ok => {
                    if (!ok) showErrorToast('Couldn’t change your status.')
                  })
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-ink transition hover:bg-slate-100"
              >
                <PresenceDot state={choice === 'auto' ? 'online' : choice} />
                <span className="min-w-0 flex-1 truncate">
                  {label}
                  {hint && (
                    <span className="ml-1.5 text-[10px] text-muted">
                      {hint}
                    </span>
                  )}
                </span>
                {current === id && <Check size={13} />}
              </button>
            ))}
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={sound}
              onClick={() => {
                setChatSoundEnabled(!sound)
                setSound(!sound)
              }}
              className="mt-1 flex w-full items-center gap-2.5 rounded-lg border-t border-line px-2.5 py-2 text-left text-xs text-ink transition hover:bg-slate-100"
            >
              {sound ? <Volume2 size={13} /> : <VolumeX size={13} />}
              <span className="flex-1">Sound for new messages</span>
              <span className="text-[10px] text-muted">
                {sound ? 'On' : 'Off'}
              </span>
            </button>
          </div>
        </FloatingPanel>
      )}
    </>
  )
}
