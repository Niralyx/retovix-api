import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { ImportHandlers } from './import-handlers';
import { ImportJobService } from './import-job.service';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

/** One import for every module. A module imports this one and registers an ImportHandler. */
@Module({ imports: [OrganizationAccessModule], controllers: [ImportsController], providers: [ImportHandlers, ImportsService, ImportJobService], exports: [ImportHandlers] })
export class ImportsModule {}
