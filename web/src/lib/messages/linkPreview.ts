import { lookup as dnsLookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'

// What a web page says about itself, for the card under a message. Our server
// fetches an address somebody typed, so it must never be talked into reaching
// anything that is not on the public internet: every address is checked at the
// moment of connecting (not before, when the name could still change), and again
// for every redirect.

const TIMEOUT_MS = 5000
const MAX_BYTES = 256 * 1024
const MAX_REDIRECTS = 3

const closed = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  closed.addSubnet(net, bits, 'ipv4')

const open6 = new BlockList()
open6.addSubnet('2000::', 3, 'ipv6')
const closed6 = new BlockList()
// Documentation, and ranges that carry an IPv4 address inside.
closed6.addSubnet('2001:db8::', 32, 'ipv6')
closed6.addSubnet('2001::', 32, 'ipv6')
closed6.addSubnet('2002::', 16, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !closed.check(address, 'ipv4')
  if (family === 6)
    return open6.check(address, 'ipv6') && !closed6.check(address, 'ipv6')
  return false
}

export function allowedUrl(text: string): URL | null {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password || url.port) return null
  const host = url.hostname.replace(/^\[|\]$/g, '')
  // An address instead of a name is connected to without being looked up.
  if (isIP(host) ? !isPublicAddress(host) : !host.includes('.')) return null
  return url
}

const publicLookup: NonNullable<http.RequestOptions['lookup']> = (
  hostname,
  options,
  callback,
) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0)
    if (
      addresses.length === 0 ||
      !addresses.every(a => isPublicAddress(a.address))
    )
      return callback(new Error('Address is not public'), '', 0)
    if (options.all) return callback(null, addresses)
    callback(null, addresses[0].address, addresses[0].family)
  })
}

type Page = { redirect: string } | { html: string } | null

const fetchPage = (url: URL, signal: AbortSignal): Promise<Page> =>
  new Promise(resolve => {
    const request = (url.protocol === 'https:' ? https : http).get(
      url,
      {
        lookup: publicLookup,
        signal,
        agent: false,
        headers: {
          accept: 'text/html,application/xhtml+xml',
          'user-agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)',
        },
      },
      response => {
        const { statusCode = 0, headers } = response
        if (statusCode >= 300 && statusCode < 400 && headers.location) {
          response.destroy()
          return resolve({ redirect: headers.location })
        }
        if (
          statusCode !== 200 ||
          !/^(text\/html|application\/xhtml)/i.test(
            headers['content-type'] ?? '',
          )
        ) {
          response.destroy()
          return resolve(null)
        }
        const chunks: Buffer[] = []
        let size = 0
        const done = () =>
          resolve({ html: Buffer.concat(chunks).toString('utf8') })
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk)
          size += chunk.length
          if (size < MAX_BYTES) return
          done()
          response.destroy()
        })
        response.on('end', done)
        response.on('error', () => resolve(null))
      },
    )
    request.on('error', () => resolve(null))
  })

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}
const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole
    const code = /^#x/i.test(name)
      ? parseInt(name.slice(2), 16)
      : parseInt(name.slice(1), 10)
    return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' '
  })
const tidy = (text: string | undefined, length: number) => {
  const clean = decode(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean
}

export type LinkPreview = { title: string; description: string; site: string }

export function readPreview(html: string, url: URL): LinkPreview | null {
  const meta = new Map<string, string>()
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,2000}>/gi)) {
    const value = (name: string) =>
      tag
        .match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'))
        ?.slice(2)
        .find(text => text !== undefined)
    const name = (value('property') ?? value('name'))?.toLowerCase()
    const content = value('content')
    if (name && content && !meta.has(name)) meta.set(name, content)
  }
  const title = tidy(
    meta.get('og:title') ??
      meta.get('twitter:title') ??
      html.match(/<title[^>]{0,200}>([^<]{1,1000})</i)?.[1],
    140,
  )
  if (!title) return null
  return {
    title,
    description: tidy(
      meta.get('og:description') ??
        meta.get('twitter:description') ??
        meta.get('description'),
      240,
    ),
    site: tidy(meta.get('og:site_name'), 60) || url.hostname,
  }
}

export async function loadLinkPreview(
  address: string,
): Promise<LinkPreview | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let url = allowedUrl(address)
  for (let step = 0; url && step <= MAX_REDIRECTS; step++) {
    const page = await fetchPage(url, signal)
    if (!page) return null
    if ('html' in page) return readPreview(page.html, url)
    try {
      url = allowedUrl(new URL(page.redirect, url).href)
    } catch {
      return null
    }
  }
  return null
}
