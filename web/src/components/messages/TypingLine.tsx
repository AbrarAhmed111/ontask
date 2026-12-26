import { Avatar } from '@/components/ui/Avatar'

type Typist = {
  userId: string
  name: string
  avatarUrl: string | null
}

const FACES = 3

// Who is writing. Its place is always kept, so that nothing moves when somebody
// starts or stops.
export function TypingLine({ people }: { people: Typist[] }) {
  const names = people.map(person => person.name.split(' ')[0])
  const text =
    names.length === 0
      ? ''
      : names.length === 1
        ? `${names[0]} is typing…`
        : names.length === 2
          ? `${names.join(' and ')} are typing…`
          : 'Several people are typing…'
  return (
    <div
      aria-live="polite"
      className="flex h-6 shrink-0 items-center gap-1.5 px-4 text-[11px] text-muted"
    >
      {text && (
        <>
          <span aria-hidden className="flex -space-x-1">
            {people.slice(0, FACES).map(({ userId, name, avatarUrl }) => (
              <Avatar
                key={userId}
                person={{ fullName: name, avatarUrl }}
                className="h-4 w-4 text-[7px] ring-2 ring-panel motion-safe:animate-[popIn_180ms_ease-out]"
              />
            ))}
          </span>
          <span
            aria-hidden
            className="flex items-center gap-[3px] rounded-full bg-slate-100 px-2 py-1.5"
          >
            {[0, 150, 300].map(delay => (
              <span
                key={delay}
                className="h-1 w-1 rounded-full bg-muted motion-safe:animate-[typingDot_1.2s_ease-in-out_infinite]"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </span>
          <span className="truncate">{text}</span>
        </>
      )}
    </div>
  )
}
