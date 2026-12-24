import { Inject, Injectable } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV, type Env } from '../../common/env';
import { type MailMessage, render } from './templates';

/** Platform SMTP. Tenant SMTP is added in milestone 3. */
@Injectable()
export class MailService {
  private readonly transport: Transporter | null;

  constructor(@Inject(ENV) private readonly env: Env) {
    const { mode, host, port, user, pass } = env.mail;
    this.transport =
      mode === 'file'
        ? null
        : createTransport({
            host, port, secure: port === 465,
            requireTLS: env.production && port !== 465,
            connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000,
            ...(user ? { auth: { user, pass } } : {}),
          });
  }

  async send(message: MailMessage) {
    const mail = render(message);
    if (this.transport) {
      await this.transport.sendMail({ from: this.env.mail.from, to: message.to, ...mail });
      return;
    }
    const folder = path.resolve('.dev-mail');
    await mkdir(folder, { recursive: true });
    const file = `${new Date().toISOString().replace(/[:.]/g, '-')}-${message.template}.txt`;
    await writeFile(path.join(folder, file), `To: ${message.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
  }
}
