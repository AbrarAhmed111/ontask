import { Check, CheckCheck, Clock } from 'lucide-react'
import type { Receipt } from '@/lib/messages/messages'

const LABEL: Record<Receipt, string> = {
  sending: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  seen: 'Seen',
}

// How far one's own message got: one tick when it is sent, two when it is
// delivered, two blue ones when it is seen.
export function MessageTicks({
  receipt,
  className = '',
}: {
  receipt: Receipt
  className?: string
}) {
  const Sign =
    receipt === 'sending' ? Clock : receipt === 'sent' ? Check : CheckCheck
  return (
    <span
      role="img"
      aria-label={LABEL[receipt]}
      title={LABEL[receipt]}
      className={`shrink-0 transition-colors duration-300 ${receipt === 'seen' ? 'text-sky-600' : 'text-muted'} ${className}`}
    >
      <Sign size={receipt === 'sending' ? 11 : 14} />
    </span>
  )
}
