'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { silence } from '@/lib/messages/audioPlayer'

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
const MAX_SECONDS = 5 * 60

export const canRecord = () =>
  typeof window !== 'undefined' &&
  typeof MediaRecorder !== 'undefined' &&
  Boolean(navigator.mediaDevices?.getUserMedia)

// A voice message: `stop` hands it over, `cancel` throws it away.
export function useVoiceRecorder(
  onRecorded: (file: File, seconds: number) => void,
  onProblem: (message: string) => void,
) {
  const [seconds, setSeconds] = useState<number | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const keep = useRef(false)
  const recorded = useRef(onRecorded)
  useEffect(() => {
    recorded.current = onRecorded
  })

  const finish = useCallback((isKept: boolean) => {
    keep.current = isKept
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const isGone = useRef(false)
  useEffect(() => {
    isGone.current = false
    return () => {
      isGone.current = true
      finish(false)
    }
  }, [finish])

  // While the browser asks whether the microphone may be used.
  const isAsking = useRef(false)
  const start = useCallback(async () => {
    if (recorder.current || isAsking.current) return
    // Else it is in the recording.
    silence()
    isAsking.current = true
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      onProblem('OnTask may not use the microphone. Allow it in the browser.')
      return
    } finally {
      isAsking.current = false
    }
    const stopStream = () => stream.getTracks().forEach(track => track.stop())
    if (isGone.current) return stopStream()
    const type = TYPES.find(t => MediaRecorder.isTypeSupported(t))
    const instance = new MediaRecorder(
      stream,
      type ? { mimeType: type } : undefined,
    )
    const chunks: Blob[] = []
    let startedAt = Date.now()
    // The microphone may need a moment.
    instance.onstart = () => {
      startedAt = Date.now()
    }
    const timer = window.setInterval(() => {
      const passed = Math.floor((Date.now() - startedAt) / 1000)
      setSeconds(passed)
      if (passed >= MAX_SECONDS) finish(true)
    }, 250)
    instance.ondataavailable = event => chunks.push(event.data)
    instance.onstop = () => {
      const length = Math.max(0.1, (Date.now() - startedAt) / 1000)
      window.clearInterval(timer)
      stopStream()
      recorder.current = null
      setSeconds(null)
      const mime = (instance.mimeType || type || 'audio/webm').split(';')[0]
      const file = new File(
        chunks,
        `voice-message.${mime === 'audio/mp4' ? 'm4a' : mime.split('/')[1]}`,
        { type: mime },
      )
      if (keep.current && file.size > 0) recorded.current(file, length)
    }
    recorder.current = instance
    keep.current = false
    setSeconds(0)
    instance.start()
  }, [finish, onProblem])

  return {
    // Null while nothing is recorded.
    seconds,
    start: () => void start(),
    stop: () => finish(true),
    cancel: () => finish(false),
  }
}
