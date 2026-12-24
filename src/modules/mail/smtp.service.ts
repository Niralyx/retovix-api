import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { sha256 } from '../../common/utils/crypto';
import type { SmtpSettings } from '../../config/env';

export interface OutgoingMail {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Sends through any SMTP server: the platform's now, each tenant's own later.
 * Connections are reused per server and login; changed settings get a new one.
 * Before tenants can enter a host, private addresses must be refused. See docs/05.
 */
@Injectable()
export class SmtpService implements OnApplicationShutdown {
  private readonly transports = new Map<string, Transporter>();

  async send(settings: SmtpSettings, mail: OutgoingMail) {
    await this.transport(settings).sendMail(mail);
  }

  /** Connects and signs in without sending. Rejects when the settings are wrong. */
  async verify(settings: SmtpSettings) {
    await this.transport(settings).verify();
  }

  onApplicationShutdown() {
    for (const transport of this.transports.values()) transport.close();
    this.transports.clear();
  }

  private transport(settings: SmtpSettings) {
    const key = sha256(JSON.stringify(settings));
    let transport = this.transports.get(key);
    if (!transport) {
      const { host, port, user, pass, requireTls } = settings;
      transport = createTransport({
        pool: true, maxConnections: 3,
        host, port, secure: port === 465, requireTLS: requireTls && port !== 465,
        connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000,
        ...(user ? { auth: { user, pass } } : {}),
      });
      this.transports.set(key, transport);
    }
    return transport;
  }
}
