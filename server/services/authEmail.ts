import { ENV } from '../config/env';

export interface AuthEmailService {
  isConfigured(): boolean;
  sendPasswordReset(to: string, resetUrl: string): Promise<void>;
  sendPasswordChanged(to: string): Promise<void>;
}

async function sendEmail(to: string, subject: string, text: string, html: string): Promise<void> {
  if (!ENV.RESEND_API_KEY || !ENV.EMAIL_FROM) {
    throw new Error('Email delivery is not configured.');
  }

  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ENV.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: ENV.EMAIL_FROM,
        to: [to],
        subject,
        text,
        html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error('Email provider request failed.');
  }

  if (!response.ok) {
    throw new Error(`Email provider rejected the message (${response.status}).`);
  }
}

export const authEmailService: AuthEmailService = {
  isConfigured: () => Boolean(ENV.RESEND_API_KEY && ENV.EMAIL_FROM),
  sendPasswordReset: async (to, resetUrl) => {
    const text = `Reset your password using this one-time link: ${resetUrl}\n\nThis link expires in 20 minutes. If you did not request this, you can ignore this email.`;
    const html = `<p>Reset your password using this one-time link:</p><p><a href="${resetUrl}">Reset password</a></p><p>This link expires in 20 minutes. If you did not request this, you can ignore this email.</p>`;
    await sendEmail(to, 'Reset your Universal Downloader Pro password', text, html);
  },
  sendPasswordChanged: async (to) => {
    const text = 'Your Universal Downloader Pro password was changed. If you did not make this change, contact support immediately.';
    const html = '<p>Your Universal Downloader Pro password was changed.</p><p>If you did not make this change, contact support immediately.</p>';
    await sendEmail(to, 'Your password was changed', text, html);
  },
};
