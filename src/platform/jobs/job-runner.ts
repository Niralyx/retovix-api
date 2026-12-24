import { type BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { MailService } from '../mail/mail.service';
import type { MailMessage } from '../mail/templates';
import type { JobDocument } from '../db/schemas';
import { JobsService } from './jobs.service';

const IDLE_WAIT = 1000;

@Injectable()
export class JobRunner implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private stopping = false;
  private loop: Promise<void> = Promise.resolve();

  constructor(
    private readonly jobs: JobsService,
    private readonly mail: MailService,
  ) {}

  start() {
    this.loop = this.run();
  }

  async beforeApplicationShutdown() {
    this.stopping = true;
    await this.loop;
  }

  /** Runs one job. False when nothing is waiting. */
  async runOne(): Promise<boolean> {
    const job = await this.jobs.claim();
    if (!job) return false;
    const about = { jobId: job._id.toHexString(), type: job.type, attempt: job.attempts };
    if (job.giveUpAt && job.giveUpAt < new Date()) {
      await this.jobs.failed(job, 'Too late to be useful', true);
      this.logger.warn({ ...about, result: 'expired' });
      return true;
    }
    try {
      await this.handle(job);
      await this.jobs.done(job);
      this.logger.log({ ...about, result: 'done' });
    } catch (error) {
      const reason = describe(error);
      const retry = await this.jobs.failed(job, reason);
      this.logger.error({ ...about, result: retry ? 'retry' : 'failed', reason });
    }
    return true;
  }

  private handle(job: JobDocument): Promise<void> {
    // Keeps "forgot password" equally fast for addresses without an account.
    if (job.type === 'nothing') return Promise.resolve();
    if (job.type === 'email') return this.mail.send(this.jobs.payload<MailMessage>(job));
    throw new Error(`No handler for job type ${job.type}`);
  }

  private async run() {
    while (!this.stopping) {
      let worked = false;
      try {
        worked = await this.runOne();
      } catch (error) {
        this.logger.error({ result: 'queue unavailable', reason: describe(error) });
      }
      if (!worked) await new Promise((resolve) => setTimeout(resolve, IDLE_WAIT));
    }
  }
}

/** Mail server answers can repeat the message or sign-in details, so only the code is kept. */
function describe(error: unknown) {
  const { name, code, responseCode } = error as { name?: string; code?: string; responseCode?: number };
  return [name ?? 'Error', code, responseCode].filter(Boolean).join(' ');
}
