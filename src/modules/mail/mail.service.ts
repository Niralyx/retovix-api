import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { newId } from '../../common/utils/uuid';
import { ENV, type Env } from '../../config/env';
import { JobRunner } from '../jobs/job-runner';
import { JobsService } from '../jobs/jobs.service';
import { SmtpService } from './smtp.service';
import { type MailMessage, render } from './templates';

interface Options {
  session?: ClientSession;
  giveUpAt?: Date;
  /** A second email with the same key is refused by the database. */
  dedupeKey?: string;
}

/** What the other modules use: `mail.queue({ template, to, ... })`. The worker sends it. */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger('Mail');

  constructor(
    private readonly jobs: JobsService,
    private readonly runner: JobRunner,
    private readonly smtp: SmtpService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    this.runner.handle<MailMessage>('email', { run: (message) => this.deliver(message) });
  }

  /** Pass the transaction, so the email exists only when the change it belongs to was saved. */
  queue(message: MailMessage, { session, ...rest }: Options = {}) {
    return this.jobs.add({ type: 'email', payload: message, ...rest }, session);
  }

  /** Says at startup whether the SMTP settings work, instead of when the first customer waits. */
  async check() {
    if (this.env.mail.mode === 'file') return;
    try {
      await this.smtp.verify(this.env.mail.smtp);
      this.logger.log(`SMTP ready: ${this.env.mail.smtp.host}`);
    } catch (error) {
      this.logger.error(`SMTP does not work: ${(error as { code?: string }).code ?? 'unknown'}. Check PLATFORM_SMTP_* in the settings.`);
    }
  }

  private async deliver(message: MailMessage) {
    const { mode, smtp, from } = this.env.mail;
    const mail = render(message);
    if (mode === 'smtp') return this.smtp.send(smtp, { from, to: message.to, ...mail });

    const folder = path.resolve('.dev-mail');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, `${newId()}-${message.template}.txt`), `To: ${message.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
  }
}
