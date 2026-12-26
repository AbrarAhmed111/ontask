import nodemailer from 'nodemailer'

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null
let smtpVerification: Promise<unknown> | null = null

// Lazily built and cached — avoids re-authenticating with the SMTP server on
// every single call from within the same server process.
function getTransporter() {
  if (transporter) return transporter
  const port = Number(process.env.SMTP_PORT ?? 587)
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS?.replace(/\s+/g, '').trim(),
    },
  })
  return transporter
}

// Whether this site sends email at all.
export function mailerConfigured(): boolean {
  return !!process.env.SMTP_HOST && !!process.env.SMTP_FROM_EMAIL
}

// Checks the SMTP server once per process. A failure is not remembered: the
// next call checks again, or one bad moment would stop every later email.
export function verifyMailer(): Promise<unknown> {
  smtpVerification ??= getTransporter()
    .verify()
    .catch((error: unknown) => {
      smtpVerification = null
      throw error
    })
  return smtpVerification
}

export async function sendMail(options: {
  to: string
  subject: string
  html: string
  text: string
}) {
  await verifyMailer()
  await getTransporter().sendMail({
    from: `"OnTask" <${process.env.SMTP_FROM_EMAIL}>`,
    // A real reply-to (rather than only ever sending from a bare "noreply"
    // identity) is one of the few things a transactional sender fully
    // controls that spam filters weigh — defaults to the same inbox if a
    // dedicated one isn't configured.
    replyTo: process.env.SMTP_REPLY_TO || process.env.SMTP_FROM_EMAIL,
    ...options,
  })
}
