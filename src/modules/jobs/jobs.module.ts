import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { JobRunner } from './job-runner';
import { Job, JobSchema } from './job.schema';
import { JobsService } from './jobs.service';

/** The queue. JobRunner does nothing until start() is called. */
@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: Job.name, schema: JobSchema }])],
  providers: [JobsService, JobRunner],
  exports: [JobsService, JobRunner],
})
export class JobsModule {}
