import { type DynamicModule, Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ENV, type Env } from '../common/env';
import { PLATFORM_MODELS } from './db/schemas';
import { JobsService } from './jobs/jobs.service';

/** Settings, platform database and job queue, shared by the API and the worker. */
@Global()
@Module({})
export class PlatformModule {
  static forRoot(env: Env): DynamicModule {
    const models = MongooseModule.forFeature(PLATFORM_MODELS);
    return {
      module: PlatformModule,
      imports: [MongooseModule.forRoot(env.dbUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 }), models],
      providers: [{ provide: ENV, useValue: env }, JobsService],
      exports: [ENV, JobsService, models],
    };
  }
}
