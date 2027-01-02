'use client'

import type { ComponentProps } from 'react'
import NextLink from 'next/link'
import { openWithin, staysHere } from '@/lib/navigation/withinWorkspace'

// next/link for the pages behind the sign-in: one to another page of the open
// workspace opens without asking the server.
export function Link({
  prefetch,
  onNavigate,
  ...props
}: Omit<ComponentProps<typeof NextLink>, 'href'> & { href: string }) {
  return (
    <NextLink
      {...props}
      // Nothing to fetch ahead for a page that opens here.
      prefetch={staysHere(props.href) ? false : prefetch}
      onNavigate={event => {
        onNavigate?.(event)
        if (openWithin(props.href, { replace: props.replace }))
          event.preventDefault()
      }}
    />
  )
}
