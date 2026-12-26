'use client'

import { useEffect, useRef, useState } from 'react'
import { AudioPlayer, IDLE, PlayerState } from '@/lib/messages/audioPlayer'

const same = (a: PlayerState, b: PlayerState) =>
  (Object.keys(a) as (keyof PlayerState)[]).every(key => a[key] === b[key])

export function useAudioPlayer({
  url,
  said,
  renew,
  onFail,
}: {
  // Undefined: not known yet. Null: there is none.
  url: string | null | undefined
  said: number | null
  renew?: () => Promise<string | null>
  onFail?: () => void
}) {
  const [state, setState] = useState<PlayerState>({
    ...IDLE,
    length: said ?? 0,
  })
  const player = useRef<AudioPlayer | null>(null)
  const callbacks = useRef({ renew, onFail })
  useEffect(() => {
    callbacks.current = { renew, onFail }
  })

  const canRenew = Boolean(renew)
  useEffect(() => {
    const made = new AudioPlayer(new Audio(), {
      said,
      onChange: next =>
        setState(previous => (same(previous, next) ? previous : next)),
      renew: canRenew
        ? async () => (await callbacks.current.renew?.()) ?? null
        : undefined,
      onFail: () => callbacks.current.onFail?.(),
    })
    player.current = made
    return () => {
      player.current = null
      made.dispose()
    }
  }, [said, canRenew])

  // After the one above, which makes the player.
  useEffect(() => {
    if (url) player.current?.setSource(url)
    else if (url === null) player.current?.setMissing()
  }, [url, said, canRenew])

  return {
    ...state,
    toggle: () => player.current?.toggle(),
    seek: (to: number) => player.current?.seek(to),
    setSpeed: (speed: number) => player.current?.setSpeed(speed),
  }
}
