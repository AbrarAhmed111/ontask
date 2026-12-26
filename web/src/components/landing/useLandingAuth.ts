import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { AuthStep } from '@/components/auth/AuthModal'
import { useAuth } from '@/hooks/useAuth'
import {
  AUTH_LINK_ERROR_PARAMS,
  readAuthLinkError,
} from '@/lib/auth/authLinkError'
import { resolvePostLoginDestination } from '@/lib/auth/postLogin'
import { showErrorToast } from '@/lib/toast'

const WORKSPACES_LOGIN_PROMPT =
  'Log in to open your Personal Workspace and your shared workspaces.'

type Invite = {
  id: string
  workspaceName: string
  invitedEmail: string | null
}

// Signing in from `/`: the dialog, the links that open it, and where somebody
// goes afterwards.
export function useLandingAuth() {
  const router = useRouter()
  const { user, ready } = useAuth()
  const [dialog, setDialog] = useState<{
    step: AuthStep
    subtitle?: string
  } | null>(null)
  const [invite, setInvite] = useState<Invite | null>(null)
  // The invitation the visitor arrived through, kept in a ref as well as
  // state: the sign-in redirect below runs when `user` changes, which can be
  // a render before or after close() clears the state copy.
  const inviteRef = useRef<Invite | null>(null)
  // Set by a link that is here to sign somebody in, or to invite them.
  const arrivingRef = useRef(false)
  const wasSignedOutRef = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const redirectingRef = useRef(false)

  // Before the sign-in is finished, which takes these out of the address.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (
      ['code', 'token_hash', 'invite'].some(name => params.has(name)) ||
      window.location.hash.includes('access_token')
    )
      arrivingRef.current = true
  }, [])

  const open = (step: AuthStep, subtitle?: string) =>
    setDialog({ step, subtitle })
  const close = () => {
    setDialog(null)
    setInvite(null)
  }

  // A workspace invitation link lands here as /?invite=&workspace=&email=
  // (signed-out visitors bounced off /workspaces by the middleware keep these
  // params too), with `authIntent=workspaces` when there was no invitation.
  // Either gets a prompt that says why.
  useEffect(() => {
    if (!ready || user) return
    const params = new URLSearchParams(window.location.search)
    const id = params.get('invite')
    if (!id && params.get('authIntent') !== 'workspaces') return
    window.history.replaceState(null, '', window.location.pathname)
    if (!id) {
      open('login', WORKSPACES_LOGIN_PROMPT)
      return
    }
    const context = {
      id,
      workspaceName: params.get('workspace') || 'the workspace',
      invitedEmail: params.get('email'),
    }
    inviteRef.current = context
    setInvite(context)
    open('login')
  }, [ready, user])

  // An emailed link that expired or was already used comes back as an error
  // instead of a session. Say so and reopen the forgot-password step, the one
  // thing the user can do next. Only the auth error params are removed.
  useEffect(() => {
    if (!ready || user) return
    const message = readAuthLinkError(
      window.location.search,
      window.location.hash,
    )
    if (!message) return
    const url = new URL(window.location.href)
    AUTH_LINK_ERROR_PARAMS.forEach(key => url.searchParams.delete(key))
    window.history.replaceState(null, '', `${url.pathname}${url.search}`)
    showErrorToast(message)
    open('forgot')
  }, [ready, user])

  // Somebody who signs in here is sent where they belong; somebody who was
  // signed in already came to see this page, so they stay. An invitation they
  // arrived through always wins (it must be answered on /workspaces);
  // otherwise the database decides — first login without invitations opens the
  // Personal Workspace (with its welcome), everyone else lands on their
  // /workspaces hub.
  useEffect(() => {
    if (!ready || redirectingRef.current) return
    if (!user) {
      wasSignedOutRef.current = true
      return
    }
    if (!wasSignedOutRef.current && !arrivingRef.current) return
    redirectingRef.current = true
    setLeaving(true)

    const params = new URLSearchParams(window.location.search)
    const from = inviteRef.current
    const inviteId = params.get('invite') ?? from?.id
    if (inviteId) {
      const next = new URLSearchParams({ invite: inviteId })
      const workspaceName = params.get('workspace') ?? from?.workspaceName
      const invitedEmail = params.get('email') ?? from?.invitedEmail
      if (workspaceName) next.set('workspace', workspaceName)
      if (invitedEmail) next.set('email', invitedEmail)
      router.replace(`/workspaces?${next.toString()}`)
      return
    }
    void resolvePostLoginDestination().then(destination =>
      router.replace(destination),
    )
  }, [ready, user, router])

  return { user, ready, leaving, dialog, invite, open, close }
}
