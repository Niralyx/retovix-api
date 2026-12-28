export type MailMessage =
  | { template: 'verify-email'; to: string; name: string; code: string }
  | { template: 'reset-password'; to: string; name: string; url: string }
  | { template: 'password-changed'; to: string; name: string; resetUrl: string }
  | { template: 'staff-invitation'; to: string; name: string; businessName: string; invitedBy: string; role: string; url: string }
  | { template: 'shop-suspended'; to: string; name: string; businessName: string; reason: string }
  | { template: 'shop-reopened'; to: string; name: string; businessName: string; url: string }
  | { template: 'server-fault'; to: string; name: string; route: string; requestId: string; kind: string }
  | { template: 'plan-request'; to: string; name: string; businessName: string; number: string; plan: string; phone: string; note: string; url: string }
  | { template: 'trial-ending'; to: string; name: string; businessName: string; planName: string; lastDay: boolean; endsAt: string; url: string }
  | { template: 'workspace-ready'; to: string; name: string; businessName: string; dashboardUrl: string };

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function render(message: MailMessage) {
  const { subject, lines, code, link } = content(message);
  const hello = message.name ? `Hello ${message.name}` : 'Hello';
  const text = [`${hello},`, ...lines, code, link && `${link.label}: ${link.url}`, 'Retovix'].filter(Boolean).join('\n\n');
  const html = `<!doctype html><html lang="en"><body style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#09090b">
<p>${escape(hello)},</p>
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
    case 'staff-invitation':
      return {
        subject: `${m.businessName.replace(/\s+/g, ' ')} invites you to Retovix`,
        lines: [`${m.invitedBy} invites you to work with ${m.businessName} on Retovix, as ${m.role}.`, 'The link below works once, for 7 days. If you do not know this business, ignore this email.'],
        link: { label: 'Accept the invitation', url: m.url },
      };
    case 'server-fault':
      return {
        subject: 'Retovix: the server had an error',
        lines: [`${m.kind} at ${m.route}`, `Look for ${m.requestId} in the log of the API.`, 'There may be more errors than this one. The next email comes in an hour at the earliest.'],
      };
    case 'shop-suspended':
      return {
        subject: `${m.businessName.replace(/\s+/g, ' ')} is suspended`,
        lines: [`We suspended ${m.businessName} on Retovix. Nobody can bill or open it for now. Your data is kept.`, `Reason: ${m.reason}`, 'Contact us to open it again.'],
      };
    case 'shop-reopened':
      return {
        subject: `${m.businessName.replace(/\s+/g, ' ')} is open again`,
        lines: [`${m.businessName} is open again on Retovix. You and your staff can go on working.`],
        link: { label: 'Sign in', url: m.url },
      };
    case 'plan-request':
      return {
        subject: `${m.businessName.replace(/\s+/g, ' ')} asks for a plan`,
        lines: [`${m.businessName}, number ${m.number}, asks for: ${m.plan}.`, ...(m.phone ? [`Phone: ${m.phone}`] : []), ...(m.note ? [`Message: ${m.note}`] : []), 'Agree on the payment with the owner first, then set the plan in the owner console.'],
        link: { label: 'Open the shop', url: m.url },
      };
    case 'trial-ending':
      return {
        subject: `${m.lastDay ? 'Last day of the free trial' : 'The free trial ends soon'}: ${m.businessName.replace(/\s+/g, ' ')}`,
        lines: [
          `The free trial of the ${m.planName} plan for ${m.businessName} ends on ${m.endsAt}.`,
          'Billing, returns, items, stock and customers go on working after that, and you can always download your data. Reports, import, new invitations and new stores stop until you have a paid plan. Nothing is deleted.',
          'To continue with a paid plan, open the plans below and ask for the one you want. You can also change to the Free plan. We never charge you without your agreement.',
        ],
        link: { label: 'See the plans', url: m.url },
      };
    case 'workspace-ready':
      return {
        subject: `${m.businessName.replace(/\s+/g, ' ')} is ready`,
        lines: [`Your Retovix workspace for ${m.businessName} is ready.`, 'It has its own private database. Open it to add products and staff.'],
        link: { label: 'Open the dashboard', url: m.dashboardUrl },
      };
  }
}
