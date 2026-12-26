// The light formatting of a message: **bold**, _italic_, __underline__,
// ~~strike~~, `code`, ``` blocks, "- " and "1. " lists, and links. Read into
// parts that React draws, so nothing written in a message is ever HTML.

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'mention'; text: string }
  | { kind: 'bold' | 'italic' | 'underline' | 'strike'; parts: Inline[] }

export type Block =
  | { kind: 'text'; parts: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: Inline[][] }

const LINK = /^https?:\/\/[^\s<>"'`]+/i
// What usually belongs to the sentence around a link and not to the link.
const TRAILING = /[.,;:!?)\]}*_~]+$/

function linkAt(text: string): string | null {
  let link = text.match(LINK)?.[0]
  if (!link) return null
  const tail = link.match(TRAILING)?.[0] ?? ''
  // Keeps the bracket of an address that has one of its own: …/Name_(thing)
  if (tail && !(tail === ')' && link.includes('(')))
    link = link.slice(0, -tail.length)
  return /^https?:\/\/[^/]/i.test(link) ? link : null
}

const MARKS = [
  { mark: '**', kind: 'bold' },
  { mark: '__', kind: 'underline' },
  { mark: '~~', kind: 'strike' },
  { mark: '_', kind: 'italic' },
] as const

const isWord = (char: string | undefined) =>
  !!char && /[\p{L}\p{N}]/u.test(char)

// `mentions` are the names to mark, with their "@".
export function readInline(text: string, mentions: string[] = []): Inline[] {
  // The longest first: "@Sara Khan" and not "@Sara".
  const names = [...mentions].sort((a, b) => b.length - a.length)
  const parts: Inline[] = []
  let plain = ''
  const flush = () => {
    if (plain) parts.push({ kind: 'text', text: plain })
    plain = ''
  }
  let at = 0
  scan: while (at < text.length) {
    const rest = text.slice(at)
    const before = text[at - 1]
    if (rest[0] === '`') {
      const end = text.indexOf('`', at + 1)
      if (end > at + 1) {
        flush()
        parts.push({ kind: 'code', text: text.slice(at + 1, end) })
        at = end + 1
        continue
      }
    }
    if (/^https?:/i.test(rest) && !isWord(before)) {
      const link = linkAt(rest)
      if (link) {
        flush()
        parts.push({ kind: 'link', text: link, href: link })
        at += link.length
        continue
      }
    }
    if (rest[0] === '@') {
      const name = names.find(
        n => rest.startsWith(n) && !isWord(rest[n.length]),
      )
      if (name) {
        flush()
        parts.push({ kind: 'mention', text: name })
        at += name.length
        continue
      }
    }
    for (const { mark, kind } of MARKS) {
      if (!rest.startsWith(mark)) continue
      // snake_case is no italics, and "** " opens nothing.
      if (kind === 'italic' && isWord(before)) continue
      const inside = at + mark.length
      if (!text[inside] || /\s/.test(text[inside])) continue
      let end = text.indexOf(mark, inside + 1)
      while (
        end !== -1 &&
        (/\s/.test(text[end - 1]) ||
          (kind === 'italic' &&
            (text[end + 1] === '_' ||
              text[end - 1] === '_' ||
              isWord(text[end + 1]))))
      )
        end = text.indexOf(mark, end + 1)
      if (end === -1) continue
      flush()
      parts.push({ kind, parts: readInline(text.slice(inside, end), mentions) })
      at = end + mark.length
      continue scan
    }
    plain += text[at]
    at += 1
  }
  flush()
  return parts
}

const BULLET = /^\s*[-•*] +(.*)$/
const NUMBER = /^\s*(\d{1,4})[.)] +(.*)$/

export function readBlocks(body: string, mentions: string[] = []): Block[] {
  const blocks: Block[] = []
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length > 0)
      blocks.push({
        kind: 'text',
        parts: readInline(paragraph.join('\n'), mentions),
      })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      const oneLine = line.trim().match(/^```(.+)```$/)
      if (oneLine) {
        flush()
        blocks.push({ kind: 'code', text: oneLine[1] })
        continue
      }
      const end = lines.findIndex((l, j) => j > i && /```\s*$/.test(l))
      if (end !== -1) {
        flush()
        const opening = line.trim().slice(3)
        const last = lines[end].replace(/```\s*$/, '')
        const code = [
          // "```ts" names a language; "```const a" is code already.
          ...(/^[a-z0-9+#-]*$/i.test(opening) ? [] : [opening]),
          ...lines.slice(i + 1, end),
          ...(last ? [last] : []),
        ]
        blocks.push({ kind: 'code', text: code.join('\n') })
        i = end
        continue
      }
    }
    const number = line.match(NUMBER)
    const bullet = number ? null : line.match(BULLET)
    if (number || bullet) {
      flush()
      const last = blocks.at(-1)
      const item = readInline(number ? number[2] : bullet![1], mentions)
      const wasList =
        i > 0 && (NUMBER.test(lines[i - 1]) || BULLET.test(lines[i - 1]))
      if (last?.kind === 'list' && last.ordered === Boolean(number) && wasList)
        last.items.push(item)
      else
        blocks.push({
          kind: 'list',
          ordered: Boolean(number),
          start: number ? Number(number[1]) : 1,
          items: [item],
        })
      continue
    }
    paragraph.push(line)
  }
  flush()
  return blocks
}

// The web addresses in a message, each once.
export function linksIn(body: string): string[] {
  const found = new Set<string>()
  const walk = (parts: Inline[]) => {
    for (const part of parts) {
      if (part.kind === 'link') found.add(part.href)
      else if ('parts' in part) walk(part.parts)
    }
  }
  for (const block of readBlocks(body)) {
    if (block.kind === 'text') walk(block.parts)
    else if (block.kind === 'list') block.items.forEach(walk)
  }
  return [...found]
}

// A message in one line, without its marks: for a quote or a preview.
export function plainText(body: string): string {
  const text = (parts: Inline[]): string =>
    parts.map(p => ('parts' in p ? text(p.parts) : p.text)).join('')
  return readBlocks(body)
    .map(block =>
      block.kind === 'code'
        ? block.text
        : block.kind === 'list'
          ? block.items.map(text).join(', ')
          : text(block.parts),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export type Mark =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'code'
  | 'block'
  | 'bullets'
  | 'numbers'
  | 'link'

const WRAP = {
  bold: '**',
  italic: '_',
  underline: '__',
  strike: '~~',
  code: '`',
} as const

// Puts a mark around what is selected, or takes it off again.
export function applyMark(
  text: string,
  start: number,
  end: number,
  mark: Mark,
): { text: string; start: number; end: number } {
  const selected = text.slice(start, end)
  if (mark === 'block') {
    const open = `${start > 0 && text[start - 1] !== '\n' ? '\n' : ''}\`\`\`\n`
    const close = `\n\`\`\`${end < text.length && text[end] !== '\n' ? '\n' : ''}`
    return {
      text: text.slice(0, start) + open + selected + close + text.slice(end),
      start: start + open.length,
      end: start + open.length + selected.length,
    }
  }
  if (mark === 'link') {
    const isLink = /^https?:\/\//i.test(selected.trim())
    const link = isLink ? selected : `https://${selected}`
    return {
      text: text.slice(0, start) + link + text.slice(end),
      start: start + link.length,
      end: start + link.length,
    }
  }
  if (mark === 'bullets' || mark === 'numbers') {
    const from = text.lastIndexOf('\n', start - 1) + 1
    const next = text.indexOf('\n', end)
    const to = next === -1 ? text.length : next
    const lines = text.slice(from, to).split('\n')
    const pattern = mark === 'bullets' ? BULLET : NUMBER
    const isList = lines.every(line => pattern.test(line))
    const changed = lines
      .map((line, index) => {
        const bare = line.replace(/^\s*(?:[-•*]|\d{1,4}[.)]) +/, '')
        if (isList) return bare
        return mark === 'bullets' ? `- ${bare}` : `${index + 1}. ${bare}`
      })
      .join('\n')
    return {
      text: text.slice(0, from) + changed + text.slice(to),
      start: from + changed.length,
      end: from + changed.length,
    }
  }
  const wrap = WRAP[mark]
  const size = wrap.length
  const before = text.slice(0, start)
  const after = text.slice(end)
  if (
    before.endsWith(wrap) &&
    after.startsWith(wrap) &&
    // The "_" of "__" is not italics.
    !(mark === 'italic' && before.endsWith('__') && !before.endsWith('___'))
  )
    return {
      text: before.slice(0, -size) + selected + after.slice(size),
      start: start - size,
      end: end - size,
    }
  return {
    text: before + wrap + selected + wrap + after,
    start: start + size,
    end: end + size,
  }
}

// Shift+Enter in a list goes on with the list; on an empty item it ends it.
export function continueList(
  text: string,
  caret: number,
): { text: string; caret: number } | null {
  const from = text.lastIndexOf('\n', caret - 1) + 1
  const line = text.slice(from, caret)
  const number = line.match(NUMBER)
  const bullet = number ? null : line.match(BULLET)
  if (!number && !bullet) return null
  if (!(number ? number[2] : bullet![1]).trim())
    return { text: text.slice(0, from) + text.slice(caret), caret: from }
  const next = number ? `\n${Number(number[1]) + 1}. ` : '\n- '
  return {
    text: text.slice(0, caret) + next + text.slice(caret),
    caret: caret + next.length,
  }
}
