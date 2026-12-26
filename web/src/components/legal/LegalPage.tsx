import { ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import fullLogo from '@/assets/img/Full-logo.png'
import { Footer } from '@/components/layout/Footer'

// Change it whenever one of these pages says something new.
const UPDATED = '26 December 2026'
// Who runs OnTask, and where to reach them.
export const OPERATOR = 'Abrar Ahmed'
export const CONTACT_URL = 'https://www.abrarahmed.pro'

export function Contact() {
  return (
    <a href={CONTACT_URL} target="_blank" rel="noreferrer">
      abrarahmed.pro
    </a>
  )
}

export function Section({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section className="mt-10 space-y-3">
      <h2 className="text-xl font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  )
}

export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string
  intro: string
  children: ReactNode
}) {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="bg-brand pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-[68px] w-[min(1120px,calc(100%-32px))] items-center">
          <Link href="/" aria-label="OnTask home page">
            <Image src={fullLogo} alt="OnTask" priority width={126} />
          </Link>
        </div>
      </header>
      <main className="mx-auto w-[min(720px,calc(100%-40px))] py-14 text-[15px] leading-7 [&_a]:font-semibold [&_a]:text-forest [&_a]:underline [&_li]:mt-1.5 [&_ul]:list-disc [&_ul]:pl-5">
        <h1 className="text-4xl font-bold tracking-tight">{title}</h1>
        <p className="mt-3 text-sm text-muted">Last updated {UPDATED}</p>
        <p className="mt-6 text-lg leading-8">{intro}</p>
        {children}
      </main>
      <Footer />
    </div>
  )
}
