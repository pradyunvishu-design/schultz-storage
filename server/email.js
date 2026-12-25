/*
 * Optional email via Resend's free tier. When RESEND_API_KEY is not configured,
 * in-app notifications still work and password recovery reports the generic
 * success message without claiming an email was sent by a provider.
 */
export async function sendEmail(config, { to, subject, text, html }) {
  if (!config.resendKey) return { sent: false, reason: 'not_configured' }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.emailFrom, to: [to], subject, text, html }),
    })
    if (!response.ok) return { sent: false, reason: `status_${response.status}` }
    return { sent: true }
  } catch {
    return { sent: false, reason: 'network' }
  }
}

export function passwordResetEmail(resetUrl) {
  return {
    subject: 'Reset your Schultz Storage admin password',
    text: `Use this one-time link within 30 minutes to choose a new password:\n\n${resetUrl}\n\nIf you did not ask for this, you can ignore this email. Your password has not changed.`,
    html: `<p>Use this one-time link within 30 minutes to choose a new password:</p><p><a href="${resetUrl}">Reset your password</a></p><p>If you did not ask for this, you can ignore this email. Your password has not changed.</p>`,
  }
}
