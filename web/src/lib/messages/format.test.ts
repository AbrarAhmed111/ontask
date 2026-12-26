import { describe, expect, it } from 'vitest'
import {
  Inline,
  applyMark,
  continueList,
  linksIn,
  plainText,
  readBlocks,
  readInline,
} from '@/lib/messages/format'

// The parts as text with the kind around them, to read them easily.
const show = (parts: Inline[]): string =>
  parts
    .map(p =>
      p.kind === 'text'
        ? p.text
        : `<${p.kind}>${'parts' in p ? show(p.parts) : p.text}</>`,
    )
    .join('')
const inline = (text: string, mentions?: string[]) =>
  show(readInline(text, mentions))

describe('formatting in a line', () => {
  it('reads the marks, also inside each other', () => {
    expect(inline('a **b** _c_ __d__ ~~e~~ `f`')).toBe(
      'a <bold>b</> <italic>c</> <underline>d</> <strike>e</> <code>f</>',
    )
    expect(inline('**a _b_ c**')).toBe('<bold>a <italic>b</> c</>')
    expect(inline('`**a**`')).toBe('<code>**a**</>')
  })

  it('leaves alone what only looks like a mark', () => {
    for (const text of [
      'snake_case_name',
      '2 ** 3 ** 4',
      '**open',
      'a * b * c',
      '__init',
      '``',
      '<b>x</b>',
      '',
    ])
      expect(inline(text)).toBe(text)
  })

  it('marks only the people who were mentioned', () => {
    const names = ['@Sara', '@Sara Khan', '@everyone']
    expect(inline('Hi @Sara Khan, @Sara and @Omar', names)).toBe(
      'Hi <mention>@Sara Khan</>, <mention>@Sara</> and @Omar',
    )
    expect(inline('@Saraswati @everyone', names)).toBe(
      '@Saraswati <mention>@everyone</>',
    )
  })

  it('finds web addresses and leaves the sentence around them', () => {
    expect(inline('See https://x.co/a?b=1, then (http://y.co).')).toBe(
      'See <link>https://x.co/a?b=1</>, then (<link>http://y.co</>).',
    )
    expect(linksIn('https://en.wikipedia.org/wiki/Go_(game)')).toEqual([
      'https://en.wikipedia.org/wiki/Go_(game)',
    ])
    // The marks of an address are its own.
    expect(linksIn('https://x.co/a_b_c and **https://y.co**')).toEqual([
      'https://x.co/a_b_c',
      'https://y.co',
    ])
  })

  it('makes a link of nothing else', () => {
    for (const text of [
      'javascript:alert(1)',
      'data:text/html,x',
      'https://',
      'www.x.co',
      '<a href="x">',
    ])
      expect(inline(text)).toBe(text)
    expect(linksIn('https://x.co"onclick="y')).toEqual(['https://x.co'])
    expect(linksIn('`https://x.co`')).toEqual([])
  })

  it('stays quick with a message full of marks', () => {
    const start = Date.now()
    readInline('**_~~`'.repeat(660))
    readInline('_a '.repeat(1300))
    expect(Date.now() - start).toBeLessThan(500)
  })
})

describe('blocks', () => {
  it('reads lists and paragraphs', () => {
    const blocks = readBlocks('Plan:\n- one\n- two\n\n1. first\n2. second\nend')
    expect(blocks.map(b => b.kind)).toEqual([
      'text',
      'list',
      'text',
      'list',
      'text',
    ])
    expect(blocks[1]).toMatchObject({ ordered: false })
    expect(blocks[3]).toMatchObject({ ordered: true, start: 1 })
  })

  it('keeps code as it was written', () => {
    expect(readBlocks('```ts\nconst a = "**b**"\n\n- x\n```')).toEqual([
      { kind: 'code', text: 'const a = "**b**"\n\n- x' },
    ])
    expect(readBlocks('```one line```')).toEqual([
      { kind: 'code', text: 'one line' },
    ])
    // Never closed: just text.
    expect(readBlocks('```\nabc')[0].kind).toBe('text')
  })

  it('is one plain line in a preview', () => {
    expect(plainText('**Hi**\n- a\n- b\n`x`')).toBe('Hi a, b x')
  })
})

describe('the buttons above the field', () => {
  it('put a mark around what is selected and take it off again', () => {
    const on = applyMark('say hi now', 4, 6, 'bold')
    expect(on).toEqual({ text: 'say **hi** now', start: 6, end: 8 })
    expect(applyMark(on.text, on.start, on.end, 'bold').text).toBe('say hi now')
    // An underlined word can be italic as well.
    expect(applyMark('__hi__', 2, 4, 'italic').text).toBe('___hi___')
  })

  it('make a list of the selected lines and back', () => {
    const list = applyMark('a\nb', 0, 3, 'numbers').text
    expect(list).toBe('1. a\n2. b')
    expect(applyMark(list, 0, list.length, 'bullets').text).toBe('- a\n- b')
    expect(applyMark(list, 0, list.length, 'numbers').text).toBe('a\nb')
  })

  it('put code on lines of its own', () => {
    expect(applyMark('x y', 2, 3, 'block').text).toBe('x \n```\ny\n```')
  })

  it('go on with a list until an empty item', () => {
    expect(continueList('1. a', 4)).toEqual({ text: '1. a\n2. ', caret: 8 })
    expect(continueList('- a\n- ', 6)).toEqual({ text: '- a\n', caret: 4 })
    expect(continueList('a', 1)).toBeNull()
  })
})
