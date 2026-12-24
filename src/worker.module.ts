import { type DynamicModule, Module } from '@nestjs/common';
import type { Env } from './common/env';
import { JobRunner } from './platform/jobs/job-runner';
import { MailService } from './platform/mail/mail.service';
import { PlatformModule } from './platform/platform.module';

@Module({})
export class WorkerModule {
  static forRoot(env: Env): DynamicModule {
    return { module: WorkerModule, imports: [PlatformModule.forRoot(env)], providers: [MailService, JobRunner] };
  }
}
