import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { MailService } from '../mail/mail.service';

export interface ServerFault {
  /** The pattern, never the real address: that names shops and customers. */
  route: string;
  requestId: string;
  error: unknown;
}

/** Tells our team when the server fails. The details stay in the log. */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger('Alerts');
  private lastHour = '';

  constructor(
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** At most one email in an hour, however much goes wrong. Never throws. */
  async serverFault({ route, requestId, error }: ServerFault) {
    const hour = new Date().toISOString().slice(0, 13);
    if (!this.env.alertEmail || hour === this.lastHour) return;
    this.lastHour = hour;
    try {
      await this.mail.queue(
        { template: 'server-fault', to: this.env.alertEmail, name: '', route, requestId, kind: error instanceof Error ? error.name : 'Unknown' },
        // Two API processes, or one that restarted, still send one.
        { dedupeKey: `server-fault:${hour}` },
      );
    } catch (reason) {
      if ((reason as { code?: unknown }).code === 11000) return;
      this.lastHour = '';
      this.logger.error('The alert could not be saved. The check from outside will notice when the database is down.');
    }
  }
}
