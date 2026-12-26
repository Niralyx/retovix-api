import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { DataExportController } from './data-export.controller';
import { DataExportService } from './data-export.service';

/** The owner's copy of everything in the shop. */
@Module({ imports: [OrganizationAccessModule], controllers: [DataExportController], providers: [DataExportService] })
export class DataExportModule {}
