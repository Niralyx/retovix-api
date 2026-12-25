import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { readEnv } from './config/load-env-file';
import { ensureIndexes } from './database/ensure-indexes';
import { ReleasesService } from './modules/releases/releases.service';
import { WorkerModule } from './worker.module';

async function sync() {
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(readEnv()));
  await ensureIndexes(app.get<Connection>(getConnectionToken()));
  await app.get(ReleasesService, { strict: false }).addFirst();
  await app.close();
}

sync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
