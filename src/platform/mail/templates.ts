export type MailMessage =
  | { template: 'verify-email'; to: string; name: string; code: string }
  | { template: 'already-registered'; to: string; name: string; loginUrl: string; resetUrl: string }
  | { template: 'reset-password'; to: string; name: string; url: string }
  | { template: 'password-changed'; to: string; name: string; resetUrl: string };

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function render(message: MailMessage) {
  const { subject, lines, code, link } = content(message);
  const text = [`Hello ${message.name},`, ...lines, code, link && `${link.label}: ${link.url}`, 'Retovix'].filter(Boolean).join('\n\n');
  const html = `<!doctype html><html lang="en"><body style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#09090b">
<p>Hello ${escape(message.name)},</p>
${lines.map((line) => `<p>${escape(line)}</p>`).join('\n')}
${code ? `<p style="font-size:28px;font-weight:bold;letter-spacing:4px">${escape(code)}</p>` : ''}
${link ? `<p><a href="${escape(link.url)}" style="color:#dc2626">${escape(link.label)}</a></p>` : ''}
<p>Retovix</p></body></html>`;
  return { subject, text, html };
}

function content(m: MailMessage): { subject: string; lines: string[]; code?: string; link?: { label: string; url: string } } {
  switch (m.template) {
    case 'verify-email':
      return {
        subject: 'Your Retovix code',
        lines: ['Enter this code to confirm your email address. It works for 10 minutes.', 'If you did not register, ignore this email. Never share the code.'],
        code: m.code,
      };
    case 'already-registered':
      return {
        subject: 'You already have a Retovix account',
        lines: ['Someone tried to register with this email address, but it already has an account.', `Forgot your password? Set a new one here: ${m.resetUrl}`],
        link: { label: 'Sign in', url: m.loginUrl },
      };
    case 'reset-password':
      return {
        subject: 'Set a new Retovix password',
        lines: ['Use the link below to set a new password. It works once, for 30 minutes.', 'If you did not ask for this, ignore this email.'],
        link: { label: 'Set a new password', url: m.url },
      };
    case 'password-changed':
      return {
        subject: 'Your Retovix password was changed',
        lines: ['Your password was changed and your other devices were signed out.', 'If this was not you, set a new password now.'],
        link: { label: 'Set a new password', url: m.resetUrl },
      };
  }
}
