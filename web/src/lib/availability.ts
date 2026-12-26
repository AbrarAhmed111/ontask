// When somebody works, in words.

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function formatTime(value: string | null) {
  if (!value) return null
  const [hour = '0', minute = '0'] = value.split(':')
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(2024, 0, 1, Number(hour), Number(minute)))
}

export function formatRange(start: string | null, end: string | null) {
  const formattedStart = formatTime(start)
  const formattedEnd = formatTime(end)
  if (!formattedStart || !formattedEnd) return 'Not set'
  return `${formattedStart} - ${formattedEnd}`
}

export function formatDays(days: number[]) {
  if (days.length === 0) return 'Days not set'
  return days
    .map(day => DAY_LABELS[day])
    .filter(Boolean)
    .join(', ')
}

export function formatMinimum(minutes: number | null) {
  if (minutes === null) return 'Not set'
  if (minutes === 0) return '0h/day'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder === 0 ? `${hours}h/day` : `${hours}h ${remainder}m/day`
}

// The time where they are now. Null when they gave no time zone, or one this
// browser does not know.
export function localTime(
  timeZone: string | null | undefined,
  now: number,
): string | null {
  if (!timeZone) return null
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    }).format(now)
  } catch {
    return null
  }
}
