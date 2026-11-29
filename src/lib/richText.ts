// Task descriptions are stored as a small HTML subset (bold, italic, lists,
// links, ...) so formatting survives a paste from GPT, Word or a web page.
// This module is the single gate: everything that is stored or rendered goes
// through sanitizeRichText, which keeps an allowlist of tags, drops every
// attribute except a safe link href, and escapes all text.

const ESCAPE_AMPERSAND =
  /&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g

// Stored values that predate the editor are plain text; anything with one of
// these tags is treated as HTML.
const HAS_HTML =
  /<\/?(?:p|div|br|strong|b|em|i|u|s|strike|del|ul|ol|li|a|h[1-6])(?=[\s/>])/i

// Whole elements whose content is never shown.
const STRIP_BLOCKS =
  /<(script|style|head|title|template|xml|object|iframe|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
const STRIP_NOISE = /<!--[\s\S]*?-->|<![\s\S]*?>|<\?[\s\S]*?\?>/g

// Source tag name -> canonical name we emit.
const CANONICAL: Record<string, string> = {
  b: 'strong',
  i: 'em',
  strike: 's',
  del: 's',
}
const KEEP = new Set(['p', 'div', 'strong', 'em', 'u', 's', 'ul', 'ol', 'li'])
const HEADING = /^h[1-6]$/
const SAFE_HREF = /^(https?:|mailto:)/i
const HREF_ATTR = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i

type OpenEntry = { key: string; close: string }

export function escapeText(text: string): string {
  return text
    .replace(ESCAPE_AMPERSAND, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function safeHref(attributes: string): string | null {
  const match = HREF_ATTR.exec(` ${attributes}`)
  if (!match) return null
  const raw = (match[1] ?? match[2] ?? match[3] ?? '')
    .replace(/&amp;/g, '&')
    .trim()
  return SAFE_HREF.test(raw) ? escapeAttribute(raw) : null
}

// Returns HTML that is safe to store and to inject with dangerouslySetInnerHTML.
// Output tags are balanced: a tag left open is closed at the end, and a closing
// tag with no matching open tag is dropped.
export function sanitizeRichText(html: string): string {
  const source = html.replace(STRIP_BLOCKS, '').replace(STRIP_NOISE, '')
  const pattern = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g
  const stack: OpenEntry[] = []
  let out = ''
  let index = 0

  const open = (key: string, openTag: string, close: string) => {
    stack.push({ key, close })
    out += openTag
  }

  const closeKey = (key: string) => {
    let position = -1
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].key === key) {
        position = i
        break
      }
    }
    if (position === -1) return
    while (stack.length > position) {
      const entry = stack.pop()
      if (entry) out += entry.close
    }
  }

  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    out += escapeText(source.slice(index, match.index))
    index = pattern.lastIndex

    const [, slash, rawName, attributes] = match
    const name = rawName.toLowerCase()
    const key = CANONICAL[name] ?? name

    if (slash) {
      closeKey(key)
    } else if (key === 'br') {
      out += '<br>'
    } else if (key === 'a') {
      const href = safeHref(attributes)
      if (href)
        open(
          key,
          `<a href="${href}" target="_blank" rel="noopener noreferrer">`,
          '</a>',
        )
    } else if (HEADING.test(key)) {
      // Headings from pasted AI answers become a bold paragraph; the card has no heading sizes.
      open(key, '<p><strong>', '</strong></p>')
    } else if (KEEP.has(key)) {
      open(key, `<${key}>`, `</${key}>`)
    }
    // Any other tag is dropped; its text is kept.
  }
  out += escapeText(source.slice(index))

  while (stack.length > 0) {
    const entry = stack.pop()
    if (entry) out += entry.close
  }
  return out
}

// Value to render: stored HTML is sanitized again, legacy plain text keeps its
// line breaks and is escaped.
export function toRichHtml(value: string | null | undefined): string {
  if (!value) return ''
  if (HAS_HTML.test(value)) return sanitizeRichText(value)
  return escapeText(value).replace(/\r\n|\r|\n/g, '<br>')
}

export function isRichTextBlank(html: string): boolean {
  return (
    html
      .replace(/<br\s*\/?>/gi, '')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, '')
      .trim() === ''
  )
}
