import { describe, expect, it } from 'vitest'
import { isRichTextBlank, sanitizeRichText, toRichHtml } from '@/lib/richText'

describe('sanitizeRichText', () => {
  it('keeps bold, italic, and bullet structure from pasted AI output', () => {
    const pasted =
      '<meta charset="utf-8"><p><strong>Goal:</strong> ship <em>fast</em></p><ul><li>First</li><li>Second <b>bold</b></li></ul>'
    expect(sanitizeRichText(pasted)).toBe(
      '<p><strong>Goal:</strong> ship <em>fast</em></p><ul><li>First</li><li>Second <strong>bold</strong></li></ul>',
    )
  })

  it('drops scripts, styles, and comments with their content', () => {
    const dirty =
      '<style>p{color:red}</style><!--[if gte mso]>x<![endif]--><script>alert(1)</script>Hi'
    expect(sanitizeRichText(dirty)).toBe('Hi')
  })

  it('strips attributes and unknown tags but keeps their text', () => {
    expect(
      sanitizeRichText(
        '<span style="color:red" onclick="x()">Hello</span> <img src=x onerror=y>',
      ),
    ).toBe('Hello ')
  })

  it('escapes stray angle brackets in text', () => {
    expect(sanitizeRichText('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d')
  })

  it('keeps existing entities as they are', () => {
    expect(sanitizeRichText('Tom&nbsp;&amp;&nbsp;Jerry')).toBe(
      'Tom&nbsp;&amp;&nbsp;Jerry',
    )
  })

  it('allows only http, https, and mailto links', () => {
    expect(
      sanitizeRichText('<a href="https://example.com/a?b=1&amp;c=2">ok</a>'),
    ).toBe(
      '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">ok</a>',
    )
    expect(sanitizeRichText('<a href="javascript:alert(1)">bad</a>')).toBe(
      'bad',
    )
    expect(sanitizeRichText('<a href=" data:text/html,x">bad</a>')).toBe('bad')
  })

  it('turns headings into bold paragraphs', () => {
    expect(sanitizeRichText('<h2>Plan</h2>')).toBe(
      '<p><strong>Plan</strong></p>',
    )
  })

  it('closes tags left open and ignores closing tags that were never opened', () => {
    expect(sanitizeRichText('</em><strong>open')).toBe('<strong>open</strong>')
  })

  it('never emits an attribute other than a link href', () => {
    const out = sanitizeRichText('<p class="x" onmouseover="y">z</p><br/>')
    expect(out).toBe('<p>z</p><br>')
  })
})

describe('toRichHtml', () => {
  it('renders legacy plain text with escaped text and line breaks', () => {
    expect(toRichHtml('Line one\nLine <two>')).toBe(
      'Line one<br>Line &lt;two&gt;',
    )
  })

  it('sanitizes values that already contain HTML', () => {
    expect(toRichHtml('<ul><li>x</li></ul>')).toBe('<ul><li>x</li></ul>')
  })

  it('treats a plain value containing an unrelated angle bracket as text', () => {
    expect(toRichHtml('x <3 you')).toBe('x &lt;3 you')
  })

  it('returns an empty string for missing values', () => {
    expect(toRichHtml(null)).toBe('')
    expect(toRichHtml('')).toBe('')
  })
})

describe('isRichTextBlank', () => {
  it('is true for editor leftovers with no text', () => {
    expect(isRichTextBlank('<div><br></div>')).toBe(true)
    expect(isRichTextBlank('&nbsp; ')).toBe(true)
    expect(isRichTextBlank('<ul><li></li></ul>')).toBe(true)
  })

  it('is false once there is text', () => {
    expect(isRichTextBlank('<p><strong>x</strong></p>')).toBe(false)
  })
})
