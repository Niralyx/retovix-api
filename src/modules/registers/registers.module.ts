import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { RegisterSessionsService } from './register-sessions.service';
import { RegistersController } from './registers.controller';
import { RegistersService } from './registers.service';

/** Billing counters and their sessions. */
@Module({ imports: [OrganizationAccessModule], controllers: [RegistersController], providers: [RegistersService, RegisterSessionsService] })
export class RegistersModule {}
