import { beforeEach, expect, it, vi } from 'vitest'

const verify = vi.fn()
const send = vi.fn()
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ verify, sendMail: send }) },
}))

const mail = { to: 'a@example.com', subject: 's', html: 'h', text: 't' }

beforeEach(() => {
  vi.resetModules()
  verify.mockReset()
  send.mockReset().mockResolvedValue(undefined)
})

it('checks the mail server once and reuses the answer', async () => {
  verify.mockResolvedValue(true)
  const { sendMail, verifyMailer } = await import('@/lib/email/mailer')

  await verifyMailer()
  await sendMail(mail)
  await sendMail(mail)

  expect(verify).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledTimes(2)
})

it('tries the mail server again after a failure instead of failing for good', async () => {
  verify.mockRejectedValueOnce(new Error('down')).mockResolvedValue(true)
  const { sendMail } = await import('@/lib/email/mailer')

  await expect(sendMail(mail)).rejects.toThrow('down')
  await sendMail(mail)

  expect(send).toHaveBeenCalledTimes(1)
})
