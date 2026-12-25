import { type BeforeApplicationShutdown, Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { JobsService } from '../jobs/jobs.service';

const EVERY = 60_000;

/**
 * Calls an address outside our server while background work is healthy. The service behind it warns us when the calls
 * stop, so it also notices a dead server and a mail server that refuses our own alerts.
 */
@Injectable()
export class HeartbeatService implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Heartbeat');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  start() {
    if (!this.env.heartbeatUrl) return;
    this.timer = setInterval(() => void this.beat(), EVERY);
    void this.beat();
  }

  beforeApplicationShutdown() {
    clearInterval(this.timer);
  }

  /** True when the call was made. */
  async beat() {
    try {
      const problems = await this.jobs.problems();
      if (problems.length) {
        this.logger.warn({ result: 'not healthy', problems });
        return false;
      }
      const answer = await fetch(this.env.heartbeatUrl, { signal: AbortSignal.timeout(10_000) });
      return answer.ok;
    } catch {
      this.logger.warn({ result: 'could not check or call' });
      return false;
    }
  }
}
