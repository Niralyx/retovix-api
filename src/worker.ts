import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { readEnv } from './load-env-file';
import { JobRunner } from './platform/jobs/job-runner';
import { WorkerModule } from './worker.module';

async function start() {
  const env = readEnv();
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(env), { logger: new ConsoleLogger({ json: env.production }) });
  app.enableShutdownHooks();
  app.get(JobRunner).start();
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
