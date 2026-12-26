// The emoji of the picker, with words to find them by. A short list on purpose:
// every device has its own full one, and any emoji typed with that works too.
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '✅']

export const EMOJI: { group: string; emoji: [string, string][] }[] = [
  {
    group: 'Smileys',
    emoji: [
      ['😀', 'grin smile happy'],
      ['😄', 'smile happy laugh'],
      ['😁', 'beam grin'],
      ['😅', 'sweat relief laugh'],
      ['😂', 'joy laugh tears'],
      ['🤣', 'rolling laugh'],
      ['🙂', 'slight smile'],
      ['🙃', 'upside down'],
      ['😉', 'wink'],
      ['😊', 'blush smile'],
      ['😍', 'heart eyes love'],
      ['🥰', 'hearts love'],
      ['😘', 'kiss'],
      ['😎', 'cool sunglasses'],
      ['🤓', 'nerd'],
      ['🤔', 'think hmm'],
      ['🤨', 'eyebrow doubt'],
      ['😐', 'neutral'],
      ['😶', 'silent'],
      ['🙄', 'eye roll'],
      ['😏', 'smirk'],
      ['😬', 'grimace awkward'],
      ['😌', 'relieved calm'],
      ['😴', 'sleep tired'],
      ['🤗', 'hug'],
      ['🤩', 'star struck wow'],
      ['🥳', 'party celebrate'],
      ['😮', 'surprised wow'],
      ['😲', 'astonished shock'],
      ['😳', 'flushed embarrassed'],
      ['🥺', 'pleading please'],
      ['😢', 'cry sad'],
      ['😭', 'sob cry'],
      ['😤', 'huff'],
      ['😡', 'angry'],
      ['🤯', 'mind blown'],
      ['😱', 'scream fear'],
      ['🤒', 'sick ill'],
      ['🫠', 'melting'],
      ['🫡', 'salute yes'],
    ],
  },
  {
    group: 'Hands',
    emoji: [
      ['👍', 'thumbs up yes good'],
      ['👎', 'thumbs down no bad'],
      ['👌', 'ok perfect'],
      ['✌️', 'peace victory'],
      ['🤞', 'fingers crossed luck'],
      ['👏', 'clap bravo'],
      ['🙌', 'raised hands hooray'],
      ['🙏', 'please thanks pray'],
      ['🤝', 'handshake deal'],
      ['💪', 'strong muscle'],
      ['👋', 'wave hello bye'],
      ['✋', 'stop hand'],
      ['👇', 'down below'],
      ['👆', 'up above'],
      ['👉', 'right point'],
      ['✍️', 'write'],
      ['👀', 'eyes look see'],
      ['🧠', 'brain smart'],
    ],
  },
  {
    group: 'Work',
    emoji: [
      ['✅', 'check done yes'],
      ['❌', 'cross no wrong'],
      ['⚠️', 'warning careful'],
      ['❗', 'important exclamation'],
      ['❓', 'question'],
      ['🔥', 'fire hot'],
      ['🚀', 'rocket launch ship'],
      ['🎯', 'target goal'],
      ['💡', 'idea light'],
      ['📌', 'pin'],
      ['📎', 'attachment clip'],
      ['📅', 'calendar date'],
      ['⏰', 'alarm time'],
      ['⏳', 'waiting hourglass'],
      ['📈', 'chart up growth'],
      ['📉', 'chart down'],
      ['📝', 'note memo'],
      ['📣', 'announcement'],
      ['🔒', 'lock secure'],
      ['🔗', 'link'],
      ['🐛', 'bug'],
      ['🛠️', 'tools fix'],
      ['💻', 'computer laptop'],
      ['📱', 'phone'],
      ['💰', 'money'],
      ['🏁', 'finish flag'],
    ],
  },
  {
    group: 'More',
    emoji: [
      ['❤️', 'heart love red'],
      ['🧡', 'heart orange'],
      ['💛', 'heart yellow'],
      ['💚', 'heart green'],
      ['💙', 'heart blue'],
      ['💜', 'heart purple'],
      ['💔', 'broken heart'],
      ['⭐', 'star'],
      ['✨', 'sparkles'],
      ['🎉', 'party tada celebrate'],
      ['🎊', 'confetti'],
      ['🎁', 'gift present'],
      ['🎂', 'cake birthday'],
      ['🏆', 'trophy win'],
      ['🥇', 'gold medal first'],
      ['☕', 'coffee break'],
      ['🍕', 'pizza lunch'],
      ['🍻', 'beers cheers'],
      ['🌞', 'sun morning'],
      ['🌙', 'moon night'],
      ['🌈', 'rainbow'],
      ['🌱', 'plant grow'],
      ['🏖️', 'beach holiday vacation'],
      ['✈️', 'plane travel'],
      ['🏠', 'home'],
      ['🎵', 'music'],
      ['⚽', 'football'],
      ['🐶', 'dog'],
      ['🐱', 'cat'],
      ['💯', 'hundred perfect'],
    ],
  },
]

const RECENT_KEY = 'ontask:recent-emoji'
const RECENT = 16

// The ones picked last on this device, the newest first.
export function recentEmoji(): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(RECENT_KEY) ?? '[]',
    )
    return Array.isArray(stored)
      ? stored
          .filter((e): e is string => typeof e === 'string')
          .slice(0, RECENT)
      : []
  } catch {
    return []
  }
}

export function rememberEmoji(emoji: string) {
  try {
    window.localStorage.setItem(
      RECENT_KEY,
      JSON.stringify(
        [emoji, ...recentEmoji().filter(e => e !== emoji)].slice(0, RECENT),
      ),
    )
  } catch {
    // Private mode: nothing is remembered.
  }
}

// The ":word" being typed at the caret. Two letters at least, so that a time
// or a ":)" is left alone.
export function emojiAt(
  text: string,
  caret: number,
): { from: number; query: string } | null {
  const match = text.slice(0, caret).match(/(?:^|\s):([a-z]{2,})$/i)
  if (!match) return null
  return { from: caret - match[1].length - 1, query: match[1] }
}

// By the beginning of a word: ":he" is heart, not "cheers".
export function suggestEmoji(query: string, limit: number): [string, string][] {
  const wanted = query.toLowerCase()
  const rank = (about: string) =>
    about.split(' ').findIndex(word => word.startsWith(wanted))
  return EMOJI.flatMap(group => group.emoji)
    .map(entry => ({ entry, at: rank(entry[1]) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => a.at - b.at)
    .slice(0, limit)
    .map(({ entry }) => entry)
}

const ONE_EMOJI =
  /\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:(?![\d#*])\p{Emoji_Component}+\p{Extended_Pictographic}?)*/gu

// Up to three emoji and nothing else, which are shown large.
export function isOnlyEmoji(body: string): boolean {
  const text = body.replace(/\s/g, '')
  if (!text || text.length > 24) return false
  const found = text.match(ONE_EMOJI)
  return Boolean(found && found.length <= 3 && found.join('') === text)
}

export function findEmoji(query: string): [string, string][] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return EMOJI.flatMap(group => group.emoji).filter(([, about]) =>
    words.every(word => about.includes(word)),
  )
}
