import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { readEnv } from './config/load-env-file';
import { HeartbeatService } from './modules/alerts/heartbeat.service';
import { JobRunner } from './modules/jobs/job-runner';
import { MailService } from './modules/mail/mail.service';
import { TrialNoticesService } from './modules/organization/billing/trial-notices.service';
import { WorkerModule } from './worker.module';

async function start() {
  const env = readEnv();
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(env), { logger: new ConsoleLogger({ json: env.production }) });
  app.enableShutdownHooks();
  app.get(JobRunner).start();
  app.get(HeartbeatService).start();
  app.get(TrialNoticesService).start();
  await app.get(MailService).check();
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
