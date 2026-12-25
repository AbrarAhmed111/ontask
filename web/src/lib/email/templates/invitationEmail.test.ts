import { expect, it } from 'vitest'
import { buildInvitationEmail } from '@/lib/email/templates/invitationEmail'

const values = {
  workspaceName: 'Acme <Studio>',
  inviterName: 'Alice\r\nBcc: x@x.co',
  message: '<b>Hi</b>',
  invitedEmail: 'new@example.com',
  acceptUrl: 'https://ontask.example/workspaces',
}

it('invites to a workspace', () => {
  const email = buildInvitationEmail(values)
  expect(email.subject).toContain('invited you to join "Acme <Studio>"')
  expect(email.subject).not.toMatch(/[\r\n]/)
  expect(email.html).toContain('Join &ldquo;Acme &lt;Studio&gt;&rdquo;')
})

it('asks a client to follow the project, and never says they join the workspace', () => {
  const email = buildInvitationEmail({
    ...values,
    projectName: 'New\nsite <i>',
  })
  expect(email.subject).toContain('shared the project')
  expect(email.subject).not.toMatch(/[\r\n]/)
  expect(email.html).toContain('Follow &ldquo;New\nsite &lt;i&gt;&rdquo;')
  expect(email.html).not.toContain('<i>')
  expect(email.html).not.toContain('<b>Hi')
  expect(`${email.subject} ${email.html} ${email.text}`).not.toMatch(
    /invited you to join|collaborate/,
  )
})
