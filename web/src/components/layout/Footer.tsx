import Image from 'next/image'
import Link from 'next/link'
import fullLogo from '@/assets/img/Full-logo.png'
import devAbbyLogo from '@/assets/img/devAbby-fulllogo.png'

const LINKS = [
  { href: '/', name: 'About OnTask' },
  { href: '/terms', name: 'Terms and Conditions' },
  { href: '/privacy', name: 'Privacy Policy' },
  { href: '/cookies', name: 'Cookie Policy' },
]

export function Footer() {
  return (
    <footer className="mx-auto flex w-[min(1120px,calc(100%-32px))] flex-col gap-5 border-t border-line py-6 text-[10px] text-muted sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col items-start ">
        <span className="text-[10px] font-semibold uppercase tracking-[0.24em] text-muted">
          Built by
        </span>
        <Image
          src={devAbbyLogo}
          alt="DevAbby"
          className="h-16 w-[242px] object-contain"
        />
      </div>
      <nav aria-label="About OnTask" className="flex flex-wrap gap-x-5 gap-y-2">
        {LINKS.map(link => (
          <Link
            key={link.href}
            href={link.href}
            className="text-xs transition hover:text-ink"
          >
            {link.name}
          </Link>
        ))}
      </nav>
    </footer>
  )
}
