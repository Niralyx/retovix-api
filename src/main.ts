import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Connection } from 'mongoose';
import { AppModule } from './app.module';
import { readEnv } from './config/load-env-file';
import { ensureIndexes } from './database/ensure-indexes';
import { JobRunner } from './modules/jobs/job-runner';
import { MailService } from './modules/mail/mail.service';
import { TrialNoticesService } from './modules/organization/billing/trial-notices.service';
import { ReleasesService } from './modules/releases/releases.service';
import { setupApp } from './setup-app';

async function start() {
  const env = readEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(env), { logger: new ConsoleLogger({ json: env.production }) });
  setupApp(app, env);
  // In production `npm run db:sync` does this once per release.
  if (!env.production) {
    await ensureIndexes(app.get<Connection>(getConnectionToken()));
    await app.get(ReleasesService).addFirst();
  }
  await app.listen(env.port);
  if (!env.production) {
    // One command is enough while developing. In production the worker is its own process.
    app.get(JobRunner).start();
    app.get(TrialNoticesService).start();
    await app.get(MailService).check();
    new Logger('Start').log(`API http://localhost:${env.port}/v1  Swagger http://localhost:${env.port}/docs`);
  }
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
