// Same table layout, inline styles and colours as invitationEmail.ts (see there
// for why). `resetUrl` is built by the server and holds nothing a person typed,
// so there is nothing to escape.
export function buildPasswordResetEmail({ resetUrl }: { resetUrl: string }) {
  const subject = 'Reset your OnTask password'
  const font = 'font-family: Arial, Helvetica, sans-serif;'

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${subject}</title>
</head>
<body style="margin: 0; padding: 0; background: #f5f6f1;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #f5f6f1; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width: 560px; width: 100%; background: #fffefa; border-radius: 20px; border: 1px solid #dfe4dc; overflow: hidden;">
          <tr>
            <td style="background: #375b4b; padding: 28px 40px;">
              <span style="${font} font-size: 18px; font-weight: 800; color: #ffffff; letter-spacing: 0.02em;">OnTask</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 36px 40px 28px;">
              <h1 style="margin: 0 0 16px; ${font} font-size: 24px; line-height: 32px; font-weight: 800; color: #18221f;">
                Reset your password
              </h1>
              <p style="margin: 0; ${font} font-size: 14px; line-height: 22px; color: #626c66;">
                Someone asked to reset the password of your OnTask account. If it was you, choose a new one here.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding: 0 40px 32px;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="border-radius: 10px; background: #375b4b;">
                    <a href="${resetUrl}" style="display: inline-block; padding: 13px 28px; ${font} font-size: 13px; font-weight: 700; color: #ffffff; text-decoration: none;">
                      Choose a new password
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding: 20px 40px 36px; border-top: 1px solid #dfe4dc;">
              <p style="margin: 0; ${font} font-size: 12px; line-height: 19px; color: #626c66;">
                The link works once and expires after an hour. If you didn&rsquo;t ask for it, ignore this email: your password stays the same.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const text = [
    'Someone asked to reset the password of your OnTask account. If it was you, choose a new one here:',
    resetUrl,
    "The link works once and expires after an hour. If you didn't ask for it, ignore this email: your password stays the same.",
  ].join('\n\n')

  return { subject, html, text }
}
