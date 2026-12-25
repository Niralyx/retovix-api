import { type BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import type { JobDocument } from './job.schema';
import { JobsService } from './jobs.service';

const IDLE_WAIT = 1000;
/** Answer of a handler that has more to do. Other waiting jobs run first. */
export const CONTINUE = Symbol('continue');

export interface JobHandler<T> {
  /** May run more than once for one job, so it must be safe to repeat. */
  run(payload: T): Promise<unknown>;
  /** After the last attempt. */
  onFailed?(payload: T): Promise<unknown>;
}

@Injectable()
export class JobRunner implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private readonly handlers = new Map<string, JobHandler<unknown>>([
    // Keeps "forgot password" equally fast for addresses without an account.
    ['nothing', { run: () => Promise.resolve() }],
  ]);
  private stopping = false;
  private loop: Promise<void> = Promise.resolve();

  constructor(private readonly jobs: JobsService) {}

  /** Modules register their own job types. */
  handle<T>(type: string, handler: JobHandler<T>) {
    if (this.handlers.has(type)) throw new Error(`Job type ${type} is registered twice`);
    this.handlers.set(type, handler);
  }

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
    const about = { jobId: job._id, type: job.type, attempt: job.attempts };
    if (job.giveUpAt && job.giveUpAt < new Date()) {
      await this.giveUp(job);
      await this.jobs.failed(job, 'Too late to be useful', true);
      this.logger.warn({ ...about, result: 'expired' });
      return true;
    }
    try {
      const handler = this.handlers.get(job.type);
      if (!handler) throw new Error(`No handler for job type ${job.type}`);
      const more = (await handler.run(this.jobs.payload(job))) === CONTINUE;
      await (more ? this.jobs.again(job) : this.jobs.done(job));
      if (!more) this.logger.log({ ...about, result: 'done' });
    } catch (error) {
      const reason = describe(error);
      const retry = await this.jobs.failed(job, reason);
      this.logger.error({ ...about, result: retry ? 'retry' : 'failed', reason });
      if (!retry) await this.giveUp(job);
    }
    return true;
  }

  private async giveUp(job: JobDocument) {
    // `job` still holds the payload that was removed from the database.
    await this.handlers.get(job.type)?.onFailed?.(this.jobs.payload(job));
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
